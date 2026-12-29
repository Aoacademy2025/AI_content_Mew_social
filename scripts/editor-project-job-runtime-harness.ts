import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import ts from "typescript";
import * as brollPreferencesModule from "../src/lib/broll-preferences";
import * as cutawayPlanModule from "../src/lib/cutaway-plan";
import * as quotaErrorModule from "../src/lib/quota-error";
import * as renderPlanPreflightModule from "../src/lib/render-plan-preflight";
import * as avatarDurationModule from "../src/lib/avatar-duration";
import * as backgroundMusicPure from "../src/lib/background-music";
import * as editorStylePresetContract from "../src/lib/editor-style-preset-contract";
import * as orchestratorSteps from "../src/lib/mcp/orchestrator-steps";
import * as headlineHookModule from "../src/lib/headline-hook";
import * as lookModule from "../src/lib/look";
import * as sceneContentPolicyModule from "../src/lib/scene-content-policy";
import * as firstClipPathModule from "../src/lib/first-clip-path";
import * as mcpChainKeyModule from "../src/lib/mcp/chain-key";
import * as geminiVoiceStylesModule from "../src/lib/gemini-voice-styles";
import * as exportEditStateModule from "../src/app/(dashboard)/video-editor/_v2/export-edit-state";
// HERO-42: the real module, not a hand-written stand-in — it is pure and has no
// React or server dependency, so the harness exercises the actual source mapping.
import * as brollSourceModule from "../src/app/(dashboard)/video-editor/_v2/broll-source";
// The real module for the same reason: what the hook posts is what this file builds.
import * as createJobBodyModule from "../src/app/(dashboard)/video-editor/_v2/create-job-body";
import type { V2Project } from "../src/app/(dashboard)/video-editor/_v2/useV2Project";
import * as brollFillYourselfModule from "../src/lib/broll-fill-yourself";
import * as minuteRoundModule from "../src/lib/minute-round";
import * as ttsPaceModule from "../src/lib/tts-pace";
import * as presenterTightenModule from "../src/lib/presenter-tighten";
import * as brollWindowStyleModule from "../src/lib/broll-window-style";
import * as stylePackCatalogModule from "../src/lib/style-pack-catalog";
import * as stylePackSnapshotModule from "../src/lib/style-pack-snapshot";
import * as styleCommunityWindowOverridesModule from "../src/lib/style-community-window-overrides";
import * as transitionSfxModule from "../src/lib/transition-sfx";
import * as motionBrollCatalogModule from "../src/lib/motion-broll-catalog";
import * as motionNarrativeModule from "../src/lib/motion-narrative";
import * as storyDirectorPlannerModule from "../src/lib/story-director-planner";
import * as brandVisualPinAdmissionModule from "../src/lib/brand-visual-pin-admission";

/** The AI-audio ceiling preflight (HERO-25) reads the user's usage window through prisma.
 *  This harness replays the create route to prove idempotency and project recovery, not
 *  quota behaviour, so the ceiling is stubbed open. The gate has its own coverage in
 *  `npm run verify:ai-audio-preflight`, which pins that both create paths run it above the
 *  line that writes the job row. */
const aiSpendLimitsModule = {
  checkAiAudioCeiling: async () => ({
    allowed: true,
    used: 0,
    ceiling: Number.POSITIVE_INFINITY,
    remaining: Number.POSITIVE_INFINITY,
  }),
};
import {
  canonicalVideoJobRequest,
  fingerprintVideoJobRequest,
  isLegacyVideoJobReplayable,
  legacyVideoJobAttemptNumber,
  legacyVideoJobIdempotencyKey,
  legacyVideoJobKeyPrefix,
  resolveLegacyVideoJobAttemptKey,
  LEGACY_VIDEO_JOB_REPLAY_WINDOW_MS,
  type LegacyVideoJobAttemptRow,
} from "../src/lib/video-job-idempotency";

type HookSlot =
  | { kind: "state"; value: unknown; setter: (next: unknown) => void }
  | { kind: "ref"; value: { current: unknown } }
  | { kind: "memo"; value: unknown; deps: readonly unknown[] }
  | {
      kind: "effect";
      create: () => void | (() => void);
      cleanup?: () => void;
      deps: readonly unknown[] | undefined;
    };

function depsEqual(
  left: readonly unknown[] | undefined,
  right: readonly unknown[] | undefined,
): boolean {
  return !!left && !!right
    && left.length === right.length
    && left.every((value, index) => Object.is(value, right[index]));
}

class HookRunner<T> {
  private readonly slots: HookSlot[] = [];
  private readonly pendingEffects = new Set<number>();
  private cursor = 0;
  private dirty = false;
  private mounted = false;
  stateUpdatesAfterUnmount = 0;
  current!: T;

  constructor(private readonly hook: () => T) {}

  readonly react = {
    useState: <V,>(initial: V): [V, (next: V | ((current: V) => V)) => void] => {
      const index = this.cursor++;
      let slot = this.slots[index] as Extract<HookSlot, { kind: "state" }> | undefined;
      if (!slot) {
        slot = {
          kind: "state",
          value: initial,
          setter: (next) => {
            if (!this.mounted) this.stateUpdatesAfterUnmount += 1;
            const previous = slot!.value as V;
            slot!.value = typeof next === "function"
              ? (next as (current: V) => V)(previous)
              : next;
            this.dirty = true;
          },
        };
        this.slots[index] = slot;
      }
      return [slot.value as V, slot.setter as (next: V | ((current: V) => V)) => void];
    },
    useRef: <V,>(initial: V): { current: V } => {
      const index = this.cursor++;
      let slot = this.slots[index] as Extract<HookSlot, { kind: "ref" }> | undefined;
      if (!slot) {
        slot = { kind: "ref", value: { current: initial } };
        this.slots[index] = slot;
      }
      return slot.value as { current: V };
    },
    useCallback: <V,>(callback: V, deps: readonly unknown[]): V => {
      const index = this.cursor++;
      let slot = this.slots[index] as Extract<HookSlot, { kind: "memo" }> | undefined;
      if (!slot || !depsEqual(slot.deps, deps)) {
        slot = { kind: "memo", value: callback, deps: [...deps] };
        this.slots[index] = slot;
      }
      return slot.value as V;
    },
    useEffect: (
      create: () => void | (() => void),
      deps?: readonly unknown[],
    ): void => {
      const index = this.cursor++;
      let slot = this.slots[index] as Extract<HookSlot, { kind: "effect" }> | undefined;
      if (!slot) {
        slot = { kind: "effect", create, deps: undefined };
        this.slots[index] = slot;
      }
      slot.create = create;
      if (!depsEqual(slot.deps, deps)) {
        slot.deps = deps ? [...deps] : undefined;
        this.pendingEffects.add(index);
      }
    },
  };

  mount(): void {
    this.mounted = true;
    this.dirty = true;
    this.flush();
  }

  unmount(): void {
    for (const slot of this.slots) {
      if (slot?.kind === "effect") {
        slot.cleanup?.();
        slot.cleanup = undefined;
      }
    }
    this.pendingEffects.clear();
    this.dirty = false;
    this.mounted = false;
  }

  rerender(): void {
    this.dirty = true;
    this.flush();
  }

  flush(): void {
    let guard = 0;
    while ((this.dirty || this.pendingEffects.size > 0) && guard++ < 50) {
      if (this.dirty) {
        this.dirty = false;
        this.cursor = 0;
        this.current = this.hook();
      }
      const effects = [...this.pendingEffects];
      this.pendingEffects.clear();
      for (const index of effects) {
        const effect = this.slots[index] as Extract<HookSlot, { kind: "effect" }>;
        effect.cleanup?.();
        effect.cleanup = effect.create() || undefined;
      }
    }
    assert.ok(guard < 50, "job hook reaches a stable render");
  }
}

type JobHook = {
  job: {
    phase: string;
    jobId?: string | null;
    queuePosition?: number | null;
    output?: {
      preview?: {
        captions?: Array<{ text: string }>;
        config?: Record<string, unknown>;
      } | null;
    } | null;
  };
  submit(): Promise<{ ok: boolean; message?: string }>;
  submitExport(input: {
    sourceJobId: string;
    subtitleOverlayConfig: unknown;
    editorSnapshot?: unknown;
  }): Promise<{ ok: boolean; message?: string }>;
  adoptJob(input: { id: string; projectId?: string | null; contentPreflightId?: string | null }): void;
  resumeFailedExportPreview(): void;
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

function canonicalRuntimeValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalRuntimeValue);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>)
      .filter(([, child]) => child !== undefined)
      .sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0)
      .map(([key, child]) => [key, canonicalRuntimeValue(child)]));
  }
  return value;
}

function runtimeRequestFingerprint(
  operation: "preview" | "export" | "broll-rerender",
  rawBody: Record<string, unknown>,
): string {
  const body = { ...rawBody };
  delete body.idempotencyKey;
  const canonical = JSON.stringify(canonicalRuntimeValue({
    version: 1,
    operation,
    body,
  }));
  return createHash("sha256").update(canonical, "utf8").digest("hex");
}

const jobPath = "src/app/(dashboard)/video-editor/_v2/useV2Job.ts";
// A Windows checkout has CRLF; the mutants below are written with LF.
const jobSource = readFileSync(jobPath, "utf8").replaceAll("\r\n", "\n");
const shellPath = "src/app/(dashboard)/video-editor/_v2/EditorV2Shell.tsx";
const shellSource = readFileSync(shellPath, "utf8");
const clipSessionPath = "src/app/(dashboard)/video-editor/_v2/use-clip-session.ts";
const clipSessionSource = readFileSync(clipSessionPath, "utf8");
const projectMenuHookPath = "src/app/(dashboard)/video-editor/_v2/use-project-menu.ts";
const projectMenuHookSource = readFileSync(projectMenuHookPath, "utf8");
const jobsRoutePath = "src/app/api/videos/jobs/route.ts";
const jobsRouteSource = readFileSync(jobsRoutePath, "utf8");
// T5: the route's export / B-roll re-render branches live in this module now. The exact-replay
// scenario loads the REAL module against the route's own symbol table (see its requireMock).
const editorExportEnqueuePath = "src/lib/editor-export-enqueue.ts";
const editorExportEnqueueSource = readFileSync(editorExportEnqueuePath, "utf8");

// useV2Job computes its `maxAiImages` disclose-then-charge ceiling from the REAL
// ./estimate module rather than a stub — the number it sends the server must match
// the number the Render Receipt already showed the user (see useV2Job.ts comment on
// `submit`). estimate.ts and its dependencies are pure (no DOM/network/React), so
// they're loaded and transpiled the same way jobSource/shellSource are above, instead
// of hand-rolling a mock that could drift from the real disclose math.
function compilePlainModule(source: string, fileName: string): string {
  return ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
    fileName,
  }).outputText;
}

function loadPlainModule(
  source: string,
  fileName: string,
  requireMock: (specifier: string) => unknown,
): Record<string, unknown> {
  const evaluatedModule = { exports: {} as Record<string, unknown> };
  const factory = new Function("require", "module", "exports", compilePlainModule(source, fileName));
  factory(requireMock, evaluatedModule, evaluatedModule.exports);
  return evaluatedModule.exports;
}

const narrationPlanPath = "src/lib/narration-plan.ts";
const narrationPlanModule = loadPlainModule(
  readFileSync(narrationPlanPath, "utf8"),
  narrationPlanPath,
  (specifier) => { throw new Error(`unhandled narration-plan import: ${specifier}`); },
);
const preprocessScriptPath = "src/app/(dashboard)/video-editor/_lib/preprocess-script.ts";
const preprocessScriptModule = loadPlainModule(
  readFileSync(preprocessScriptPath, "utf8"),
  preprocessScriptPath,
  (specifier) => {
    if (specifier === "@/lib/narration-plan") return narrationPlanModule;
    throw new Error(`unhandled preprocess-script import: ${specifier}`);
  },
);
const automixPlanPath = "src/lib/automix-plan.ts";
const automixPlanModule = loadPlainModule(
  readFileSync(automixPlanPath, "utf8"),
  automixPlanPath,
  (specifier) => {
    if (specifier === "./motion-narrative") return motionNarrativeModule;
    throw new Error(`unhandled automix-plan import: ${specifier}`);
  },
);
const estimatePath = "src/app/(dashboard)/video-editor/_v2/estimate.ts";
const estimateModule = loadPlainModule(
  readFileSync(estimatePath, "utf8"),
  estimatePath,
  (specifier) => {
    if (specifier === "../_lib/preprocess-script") return preprocessScriptModule;
    if (specifier === "@/lib/automix-plan") return automixPlanModule;
    if (specifier === "@/lib/cutaway-plan") return cutawayPlanModule;
    if (specifier === "@/lib/minute-round") return minuteRoundModule;
    if (specifier === "@/lib/tts-pace") return ttsPaceModule;
    throw new Error(`unhandled estimate module import: ${specifier}`);
  },
);

// EditorV2Shell's FailedView delegates classification/copy to failure-view.ts (pure,
// no imports) so the exact-code matching stays covered by the real fixtures instead of
// a mock that could silently drift — same rationale as ./estimate above.
const failureViewPath = "src/app/(dashboard)/video-editor/_v2/failure-view.ts";
const failureViewModule = loadPlainModule(
  readFileSync(failureViewPath, "utf8"),
  failureViewPath,
  (specifier) => { throw new Error(`unhandled failure-view module import: ${specifier}`); },
);

function compileJobHook(source: string): string {
  return ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
    fileName: jobPath,
  }).outputText;
}

function createImmediateClientPoller(options: {
  task(signal: AbortSignal): Promise<void>;
}) {
  let running = false;
  let controller: AbortController | null = null;
  const run = () => {
    if (!running || controller) return;
    const current = new AbortController();
    controller = current;
    void options.task(current.signal).catch(() => {}).finally(() => {
      if (controller === current) controller = null;
    });
  };
  return {
    start() { if (!running) { running = true; run(); } },
    stop() { running = false; controller?.abort(); controller = null; },
    wake() { run(); },
    isRunning() { return running; },
  };
}

function browserDocumentMock() {
  return {
    visibilityState: "visible",
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  };
}

function compileEditorShell(source: string): string {
  return ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
      jsx: ts.JsxEmit.ReactJSX,
    },
    fileName: shellPath,
  }).outputText;
}

function compileJobsRoute(source: string): string {
  return ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
    fileName: jobsRoutePath,
  }).outputText;
}

type RuntimeNode = {
  type: unknown;
  props: Record<string, unknown> & { children?: unknown };
};

function runtimeNodes(root: unknown): RuntimeNode[] {
  const found: RuntimeNode[] = [];
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) {
      value.forEach(visit);
      return;
    }
    if (!value || typeof value !== "object") return;
    const node = value as Partial<RuntimeNode>;
    if ("type" in node && node.props && typeof node.props === "object") {
      found.push(node as RuntimeNode);
      visit(node.props.children);
    }
  };
  visit(root);
  return found;
}

async function settleShell(runner: HookRunner<unknown>): Promise<void> {
  for (let index = 0; index < 10; index += 1) await Promise.resolve();
  runner.flush();
}

type ShellProject = Record<string, unknown> & {
  projectId: string;
  projectReady: boolean;
  projectInitialization: string;
  recovery: { status: string };
  canRunProjectOperation(): boolean;
};

function makeShellProject(
  projectId: string,
  canRunProjectOperation: () => boolean,
): ShellProject {
  return {
    projectId,
    projectReady: true,
    projectInitialization: "ready",
    recovery: { status: "none" },
    canRunProjectOperation,
    projectTitle: "Owned project",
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
    resetProject: () => Promise.resolve(null),
    completeArchivedProject: () => true,
    retryProjectBootstrap: () => undefined,
    retryConflictServerRefresh: () => Promise.resolve(),
    chooseLocalProjectDraft: () => Promise.resolve(),
    chooseServerProjectDraft: () => undefined,
  };
}

function mountEditorShell(input: {
  getProject(): ShellProject;
  submit(): Promise<{ ok: boolean; message?: string }>;
  fetch(url: string, init?: Record<string, unknown>): Promise<unknown>;
  navigations: string[];
  job?: Record<string, unknown>;
  resumeJob?: (jobId: string) => void;
  resumeExportEditSnapshot?: () => void;
  creditsLive?: boolean;
  resetJob?: () => void;
  /** What the `usePendingEditDraft` stub returns (default: no draft, nothing to save). */
  pendingEditDraft?: Record<string, unknown>;
}) {
  const markers = new Map<string, { displayName: string }>();
  const marker = (name: string) => {
    let value = markers.get(name);
    if (!value) {
      value = { displayName: name };
      markers.set(name, value);
    }
    return value;
  };
  const fakeReact: Record<string, unknown> = {};
  const evaluatedModule = { exports: {} as Record<string, unknown> };
  const jobApi = {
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
      ...input.job,
    },
    submit: input.submit,
    submitExport: async () => ({ ok: true }),
    cancel: async () => ({ ok: true }),
    reset: () => { if (input.resetJob) { jobApi.job.phase = "idle"; input.resetJob(); } },
    adoptJob: () => undefined,
    resumeJob: input.resumeJob ?? (() => undefined),
    resumeExportEditSnapshot: input.resumeExportEditSnapshot ?? (() => undefined),
    markPreviewMissing: () => undefined,
  };
  const jsx = (type: unknown, props: Record<string, unknown> | null) => ({
    type,
    props: props ?? {},
  });
  const factory = new Function(
    "require",
    "module",
    "exports",
    "fetch",
    "window",
    compileEditorShell(shellSource),
  );
  const requireMock = (specifier: string): unknown => {
    if (specifier === "react") return fakeReact;
    if (specifier === "react/jsx-runtime") {
      return { jsx, jsxs: jsx, Fragment: marker("Fragment") };
    }
    if (specifier === "next/link") {
      return { __esModule: true, default: marker("Link") };
    }
    if (specifier === "next/navigation") {
      return { useRouter: () => ({ push: () => undefined }) };
    }
    if (specifier === "./failure-view") return failureViewModule;
    if (specifier === "sonner") {
      return {
        toast: {
          error: () => undefined,
          success: () => undefined,
          info: () => undefined,
          warning: () => undefined,
        },
      };
    }
    if (specifier === "lucide-react") {
      return new Proxy({}, { get: (_target, key) => marker(String(key)) });
    }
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
    if (specifier === "@/lib/authenticated-fetch") return { authenticatedFetch: input.fetch };
    if (specifier === "@/lib/render-plan-preflight") return renderPlanPreflightModule;
    if (specifier === "@/lib/ai-spend-limits") return aiSpendLimitsModule;
    if (specifier === "@/lib/avatar-duration") return avatarDurationModule;
    if (specifier === "@/lib/heygen-avatar-engine") return { HEYGEN_ENGINE_INCOMPATIBLE_MESSAGE: "incompatible" };
    if (specifier === "@/lib/quota-error") return quotaErrorModule;
    if (specifier === "@/components/ui/dropdown-menu") {
      return Object.fromEntries([
        "DropdownMenu", "DropdownMenuContent", "DropdownMenuItem", "DropdownMenuLabel",
        "DropdownMenuSeparator", "DropdownMenuTrigger",
      ].map((name) => [name, marker(name)]));
    }
    if (specifier === "@/components/ui/alert-dialog") {
      return Object.fromEntries([
        "AlertDialog", "AlertDialogAction", "AlertDialogCancel", "AlertDialogContent",
        "AlertDialogDescription", "AlertDialogFooter", "AlertDialogHeader", "AlertDialogTitle",
      ].map((name) => [name, marker(name)]));
    }
    // The real wiring of project, draft and job, over the stubs below.
    if (specifier === "./use-clip-session") return loadPlainModule(clipSessionSource, clipSessionPath, requireMock);
    if (specifier === "./use-project-menu") {
      const mod = { exports: {} as Record<string, unknown> };
      const run = new Function(
        "require",
        "module",
        "exports",
        "fetch",
        compilePlainModule(projectMenuHookSource, projectMenuHookPath),
      );
      run(requireMock, mod, mod.exports, input.fetch);
      return mod.exports;
    }
    // Its part for the clip pages (`scripts/verify-clip-session.ts`), which the Shell never runs.
    if ([
      "./usePostPhaseEditor", "./pending-edit-view", "./subtitle-draft-storage", "./subtitle-style",
      "@/lib/ai-picture-orders", "@/lib/broll-playback", "@/lib/credit-costs", "@/lib/look", "@/lib/mcp/subtitle-quality",
    ].includes(specifier)) return {};
    if (specifier === "./useV2Project") return { useV2Project: input.getProject };
    if (specifier === "./useV2Job") return { useV2Job: () => jobApi };
    // T8 (ADR 0064, G21): this harness replays the Shell's wiring, not the Pending Edit Draft
    // fetch itself (that's `scripts/verify-editor-pending-draft.ts`'s job) — the default "no
    // draft" posture here matches every test's fixtures, which predate this feature.
    if (specifier === "./usePendingEditDraft") {
      return {
        usePendingEditDraft: () => input.pendingEditDraft ?? ({ pendingEdit: null, reloadPendingEdit: async () => null }),
      };
    }
    if (specifier === "./Step1Script") return { Step1Script: marker("Step1Script") };
    if (specifier === "./Step2Elements") return { Step2Elements: marker("Step2Elements") };
    if (specifier === "./RenderingScreen") return { RenderingScreen: marker("RenderingScreen") };
    if (specifier === "./NarrationDurationReview") return { NarrationDurationReview: marker("NarrationDurationReview") };
    if (specifier === "./PostPhase") return { PostPhase: marker("PostPhase") };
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
    if (specifier === "../_hooks/useCreditsQuota") return { CREDITS_LIVE_CLIENT: input.creditsLive ?? true };
    if (specifier === "./project-menu") {
      return {
        PROJECT_STATUS_FILTER_LABEL: { all: "all" },
        fetchRecentProjectMenu: async () => {
          const response = await input.fetch("/api/editor-projects", { cache: "no-store" }) as {
            ok: boolean;
            json(): Promise<{ projects?: unknown[] }>;
          };
          if (!response.ok) throw new Error("โหลดรายการโปรเจกต์ไม่สำเร็จ กรุณาลองใหม่");
          const payload = await response.json();
          const projects = Array.isArray(payload.projects) ? payload.projects : [];
          return { projects: projects.slice(0, 8), total: projects.length };
        },
        filterProjectMenuItems: (items: unknown[]) => items,
        projectDeleteBlocked: () => false,
        projectMenuDate: () => null,
        projectStatusLabel: (status: string) => status,
        // T9 (ADR 0063): mirrors the real pure function so this harness's render of
        // EditorV2Shell's project menu stays in sync with the actual label contract.
        projectMenuAgentLabel: (proj: { createdVia?: string }) =>
          proj.createdVia === "mcp" ? "สร้างผ่าน AI agent" : null,
      };
    }
    if (specifier === "@/lib/video-export-name") {
      return { resolveVideoDownloadFilename: () => "project.mp4" };
    }
    if (specifier === "@/lib/customer-api-error") {
      return { customerApiErrorMessage: (_payload: unknown, fallback: string) => fallback, customerSentence: () => null };
    }
    if (specifier === "@/lib/use-me") {
      return { fetchMe: async () => ({ firstClipPath: false }) };
    }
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
    if (specifier === "@/lib/style-pack-catalog") {
      return { isActiveStylePackId: () => false };
    }
    if (specifier === "@/lib/motion-broll-catalog") {
      return { isMotionThemeId: () => false };
    }
    if (specifier === "@/lib/video-template-apply") {
      return { findFlagshipMotionPreset: () => null };
    }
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
      return {
        findFirstClipStarter: () => undefined,
        shouldApplyFirstClipStarterScript: () => false,
      };
    }
    if (specifier === "@/lib/use-dynamic-thai-loanwords") {
      return { useDynamicThaiLoanwords: () => 0 };
    }
    if (specifier === "@/components/style-community/StyleCommunityDrawer") {
      return { StyleCommunityDrawer: marker("StyleCommunityDrawer") };
    }
    throw new Error(`unhandled editor shell import: ${specifier}`);
  };
  Object.assign(fakeReact, {
    useState: (...args: unknown[]) => runner.react.useState(args[0]),
    useRef: (...args: unknown[]) => runner.react.useRef(args[0]),
    useCallback: (...args: unknown[]) => runner.react.useCallback(args[0], args[1] as readonly unknown[]),
    useEffect: (...args: unknown[]) => runner.react.useEffect(
      args[0] as () => void | (() => void),
      args[1] as readonly unknown[] | undefined,
    ),
  });
  factory(
    requireMock,
    evaluatedModule,
    evaluatedModule.exports,
    input.fetch,
    {
      location: {
        href: "https://example.test/video-editor?ui=v2&projectId=archived-project",
        assign: (url: string) => input.navigations.push(url),
      },
    },
  );
  const EditorV2Shell = evaluatedModule.exports.EditorV2Shell as () => unknown;
  const runner = new HookRunner(EditorV2Shell);
  runner.mount();
  return { runner, marker };
}

export async function verifyPostExportEditStateResume(): Promise<void> {
  const resumedSourceJobs: string[] = [];
  let resumedSnapshotCount = 0;
  const project = makeShellProject("post-export-edit-project", () => true);
  Object.assign(project, {
    projectStatus: "exported",
    activeJobId: "stale-source-preview-job",
    activeExportJobId: "latest-export-job",
  });
  const { runner } = mountEditorShell({
    getProject: () => project,
    submit: async () => ({ ok: true }),
    fetch: async () => ({ ok: true, json: async () => ({ projects: [] }) }),
    navigations: [],
    job: {
      phase: "done",
      jobId: "latest-export-job",
      jobType: "export",
      projectId: project.projectId,
      progress: 100,
      output: {
        version: 2,
        videoUrl: "/api/videos/exported.mp4",
        sourceJobId: "stale-source-preview-job",
        editSnapshot: {
          version: 1,
          videoUrl: "/api/videos/latest-preview.mp4",
          preview: {
            captions: [{ text: "latest edited caption", startMs: 0, endMs: 1_000 }],
            config: { bgVideos: [] },
            voiceUrl: "/api/audio/voice.mp3",
            audioDurationMs: 1_000,
          },
          captions: [{ text: "latest edited caption", startMs: 0, endMs: 1_000 }],
          originalCaptions: [{ text: "original caption", startMs: 0, endMs: 1_000 }],
          subtitleConfig: {
            preset: "plain",
            effect: "none",
            fontFamily: "Kanit",
            bold: true,
            fontWeight: 900,
            fontSize: 80,
            textColor: "#FFFFFF",
            accentColor: "#FFE500",
            shadow: false,
            outline: false,
            outlineSize: 0,
            verticalPos: 82,
          },
          cardLen: "sentence",
          captionOverrides: { "0": { textColor: "#FFFFFF" } },
        },
      },
    },
    resumeJob: (jobId) => resumedSourceJobs.push(jobId),
    resumeExportEditSnapshot: () => { resumedSnapshotCount += 1; },
  });

  const exportedView = runtimeNodes(runner.current).find((node) => (
    typeof node.type === "function" && node.type.name === "ExportedView"
  ));
  assert.ok(exportedView, "completed export renders the exported view");
  const onEditPreview = exportedView.props.onEditPreview;
  assert.equal(typeof onEditPreview, "function", "completed export offers edit-resume");
  (onEditPreview as () => void)();
  assert.deepEqual({ resumedSnapshotCount, resumedSourceJobs }, {
    resumedSnapshotCount: 1,
    resumedSourceJobs: [],
  }, "edit-resume restores the latest exported editor snapshot instead of the stale source preview");
  runner.unmount();

  const legacyResumedSourceJobs: string[] = [];
  let legacySnapshotCount = 0;
  const legacy = mountEditorShell({
    getProject: () => project,
    submit: async () => ({ ok: true }),
    fetch: async () => ({ ok: true, json: async () => ({ projects: [] }) }),
    navigations: [],
    job: {
      phase: "done",
      jobId: "legacy-export-job",
      jobType: "export",
      projectId: project.projectId,
      progress: 100,
      output: {
        version: 2,
        videoUrl: "/api/videos/legacy-export.mp4",
        sourceJobId: "legacy-source-preview-job",
      },
    },
    resumeJob: (jobId) => legacyResumedSourceJobs.push(jobId),
    resumeExportEditSnapshot: () => { legacySnapshotCount += 1; },
  });
  const legacyExportedView = runtimeNodes(legacy.runner.current).find((node) => (
    typeof node.type === "function" && node.type.name === "ExportedView"
  ));
  assert.equal(typeof legacyExportedView?.props.onEditPreview, "function");
  (legacyExportedView?.props.onEditPreview as () => void)();
  assert.deepEqual({ legacySnapshotCount, legacyResumedSourceJobs }, {
    legacySnapshotCount: 0,
    legacyResumedSourceJobs: ["legacy-source-preview-job"],
  }, "exports created before snapshot support retain the source-preview fallback");
  legacy.runner.unmount();

  await failedExportReturnsToLatestAdoptedBrollPreview(jobSource);
  await failedExportRecoverySurvivesProjectReopen(jobSource);
}

/** The Shell's part of saving subtitles on the server: which draft reaches the editor, when it is
 *  read again, and the one save hint for project and subtitles. */
export async function verifySubtitleSaveShellWiring(): Promise<void> {
  const mount = (input: {
    job: Record<string, unknown>;
    pendingEdit: Record<string, unknown> | null;
    pendingEditUnread?: boolean;
    saveStatus?: string;
    subtitleSaveStatus?: string;
  }) => {
    const calls = { reload: 0, resumed: 0, projectRetry: 0, subtitleRetry: 0 };
    const reloads: Array<() => void> = [];
    const project = makeShellProject("subtitle-save-project", () => true);
    Object.assign(project, {
      activeJobId: "preview-job",
      saveStatus: input.saveStatus ?? "idle",
      retryProjectSave: () => { calls.projectRetry += 1; },
    });
    const reloadPendingEdit = () => {
      calls.reload += 1;
      return new Promise<null>((resolve) => { reloads.push(() => resolve(null)); });
    };
    const { runner, marker } = mountEditorShell({
      getProject: () => project,
      submit: async () => ({ ok: true }),
      fetch: async () => ({ ok: true, json: async () => ({ projects: [] }) }),
      navigations: [],
      job: { projectId: project.projectId, progress: 100, ...input.job },
      resumeExportEditSnapshot: () => { calls.resumed += 1; },
      pendingEditDraft: {
        pendingEdit: input.pendingEdit,
        pendingEditUnread: input.pendingEditUnread ?? false,
        reloadPendingEdit,
        subtitleSave: { retry: () => { calls.subtitleRetry += 1; } },
        subtitleSaveStatus: input.subtitleSaveStatus ?? "idle",
      },
    });
    const node = (name: string) => runtimeNodes(runner.current).find(({ type }) => (
      type === marker(name) || (typeof type === "function" && type.name === name)
    ));
    return { runner, calls, reloads, project, node };
  };
  const draft = { revision: 3, baseJobId: "preview-job", draft: {} };
  const exported = {
    phase: "done", jobId: "export-job", jobType: "export",
    output: { version: 2, videoUrl: "/api/videos/exported.mp4", sourceJobId: "preview-job", editSnapshot: {} },
  };

  const done = mount({ job: exported, pendingEdit: draft });
  assert.equal(done.calls.reload, 1, "a finished export reads the draft again");
  (done.node("ExportedView")?.props.onEditPreview as () => void)();
  assert.deepEqual([done.calls.reload, done.calls.resumed], [2, 0], "a draft still held is checked before the editor opens");
  done.reloads[1]!();
  await settleShell(done.runner);
  assert.equal(done.calls.resumed, 1, "the editor then opens");
  (done.node("ExportedView")?.props.onEditPreview as () => void)();
  done.project.projectId = "another-project";
  done.runner.rerender();
  done.reloads.at(-1)!();
  await settleShell(done.runner);
  assert.equal(done.calls.resumed, 1, "but not over another project opened meanwhile");
  done.runner.unmount();

  const none = mount({ job: exported, pendingEdit: null });
  (none.node("ExportedView")?.props.onEditPreview as () => void)();
  assert.deepEqual([none.calls.reload, none.calls.resumed], [1, 1], "no draft: the editor opens at once");
  none.runner.unmount();

  const unread = mount({ job: exported, pendingEdit: null, pendingEditUnread: true });
  (unread.node("ExportedView")?.props.onEditPreview as () => void)();
  assert.deepEqual([unread.calls.reload, unread.calls.resumed], [2, 0], "a draft that could not be read is asked about first");
  unread.reloads[1]!();
  await settleShell(unread.runner);
  assert.equal(unread.calls.resumed, 1, "the editor opens even when that fails again");
  unread.runner.unmount();

  const failed = mount({ job: { phase: "failed", jobId: "export-job", jobType: "export", errorMessage: "x" }, pendingEdit: draft });
  assert.equal(failed.calls.reload, 1, "a failed export reads the draft again too");
  failed.runner.unmount();

  const preview = { phase: "done", jobId: "preview-job", jobType: "create", output: { videoUrl: "/a.mp4", preview: { captions: [] } } };
  for (const [name, pendingEdit, expected] of [
    ["the draft of the render on screen reaches the editor", draft, draft],
    ["the draft of an earlier render does not", { ...draft, baseJobId: "older-job" }, null],
  ] as const) {
    const open = mount({ job: preview, pendingEdit });
    const editor = open.node("PostPhase") ?? open.node("PostPhaseMobile");
    assert.ok(editor, "a finished preview opens the editor");
    assert.equal(editor.props.pendingEdit, expected, name);
    assert.equal(open.calls.reload, 0, "a preview does not count as a finished export");
    open.runner.unmount();
  }

  for (const [saveStatus, subtitleSaveStatus, shown, retried] of [
    ["idle", "idle", "idle", [0, 0]],
    ["saved", "idle", "saved", [0, 0]],
    ["idle", "saved", "saved", [0, 0]],
    ["saved", "saving", "saving", [0, 0]],
    ["saving", "error", "error", [0, 1]],
    ["error", "saved", "error", [1, 0]],
    ["error", "error", "error", [1, 1]],
  ] as const) {
    const topbar = mount({ job: preview, pendingEdit: null, saveStatus, subtitleSaveStatus });
    const hint = topbar.node("SaveStatus");
    assert.equal(hint?.props.status, shown, `project ${saveStatus} + subtitles ${subtitleSaveStatus}`);
    (hint?.props.onRetry as () => void)();
    assert.deepEqual([topbar.calls.projectRetry, topbar.calls.subtitleRetry], retried, "retry goes to whichever failed");
    topbar.runner.unmount();
  }
}

async function sameTickConflictBlocksSubmitAndExport(source: string): Promise<void> {
  const fetchCalls: Array<{ url: string; init: Record<string, unknown> }> = [];
  const storageOperations: string[] = [];
  let operationsAllowed = true;
  const project = {
    projectId: "job-gate-project",
    projectReady: true,
    projectInitialization: "ready",
    recovery: { status: "none" },
    projectStatus: "draft",
    activeJobId: null,
    activeExportJobId: null,
    previewMediaState: null,
    canRunProjectOperation: () => operationsAllowed,
    mode: "script",
    script: "render me",
    clipUrl: "",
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
  const evaluatedModule = { exports: {} as Record<string, unknown> };
  const fakeReact: Record<string, unknown> = {};
  const factory = new Function(
    "require",
    "module",
    "exports",
    "fetch",
    "window",
    "document",
    "setInterval",
    "clearInterval",
    compileJobHook(source),
  );
  const fetchRuntime = async (url: string, init: Record<string, unknown> = {}) => {
    fetchCalls.push({ url, init });
    return {
      ok: true,
      status: 200,
      async json() { return { jobId: "unexpected-job" }; },
    };
  };
  const requireMock = (specifier: string): unknown => {
    if (specifier === "react") return fakeReact;
    if (specifier === "./create-job-body") return createJobBodyModule;
    if (specifier === "./estimate") return estimateModule;
    if (specifier === "./ExpiredPreviewView") {
      return {
        mediaStateFromJobPoll: (state: unknown, fallback: unknown) => state ?? fallback,
        previewMediaStateAfterVideoError: (state: unknown) => state,
      };
    }
    if (specifier === "./export-edit-state") return exportEditStateModule;
    if (specifier === "@/lib/video-job-idempotency") {
      return {
        fingerprintVideoJobRequest: async (
          operation: "preview" | "export" | "broll-rerender",
          body: Record<string, unknown>,
        ) => runtimeRequestFingerprint(operation, body),
      };
    }
    if (specifier === "@/lib/provider-errors") {
      return {
        isProviderErrorCode: (value: unknown) => [
          "invalid_key", "quota", "rate_limit", "transient", "fatal",
        ].includes(String(value)),
      };
    }
    if (specifier === "@/lib/authenticated-fetch") {
      return { authenticatedFetch: fetchRuntime };
    }
    if (specifier === "@/lib/client-polling") {
      return { createClientPoller: createImmediateClientPoller };
    }
    if (specifier === "@/lib/render-plan-preflight") return renderPlanPreflightModule;
    if (specifier === "@/lib/ai-spend-limits") return aiSpendLimitsModule;
    if (specifier === "@/lib/avatar-duration") return avatarDurationModule;
    if (specifier === "@/lib/heygen-avatar-engine") return { HEYGEN_ENGINE_INCOMPATIBLE_MESSAGE: "incompatible" };
    if (specifier === "@/lib/quota-error") return quotaErrorModule;
    if (specifier === "@/lib/broll-preferences") return brollPreferencesModule;
    throw new Error(`unhandled job hook import: ${specifier}`);
  };
  Object.assign(fakeReact, {
    useState: (...args: unknown[]) => runner.react.useState(args[0]),
    useRef: (...args: unknown[]) => runner.react.useRef(args[0]),
    useCallback: (...args: unknown[]) => runner.react.useCallback(
      args[0],
      args[1] as readonly unknown[],
    ),
    useEffect: (...args: unknown[]) => runner.react.useEffect(
      args[0] as () => void | (() => void),
      args[1] as readonly unknown[] | undefined,
    ),
  });
  factory(
    requireMock,
    evaluatedModule,
    evaluatedModule.exports,
    fetchRuntime,
    {
      localStorage: {
        getItem: () => null,
        setItem: (key: string) => storageOperations.push(`set:${key}`),
        removeItem: (key: string) => storageOperations.push(`remove:${key}`),
      },
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    },
    browserDocumentMock(),
    () => ({}) as unknown,
    () => undefined,
  );
  const useV2Job = evaluatedModule.exports.useV2Job as (input: typeof project) => JobHook;
  const runner = new HookRunner(() => useV2Job(project));
  runner.mount();

  // This is the conflict-before-rerender condition: the object captured by the job
  // hook still says ready/recovery-none, while the lifecycle-owned ref getter has
  // synchronously changed to false.
  operationsAllowed = false;
  const before = {
    fetches: fetchCalls.length,
    storage: storageOperations.length,
    phase: runner.current.job.phase,
  };
  const submit = await runner.current.submit();
  const exportResult = await runner.current.submitExport({
    sourceJobId: "preview-job",
    subtitleOverlayConfig: {},
  });
  runner.flush();
  assert.deepEqual({
    submitOk: submit.ok,
    exportOk: exportResult.ok,
    fetchDelta: fetchCalls.length - before.fetches,
    storageDelta: storageOperations.length - before.storage,
    phase: runner.current.job.phase,
  }, {
    submitOk: false,
    exportOk: false,
    fetchDelta: 0,
    storageDelta: 0,
    phase: before.phase,
  }, "submit and export consult synchronous project lifecycle ownership before side effects");
}

async function recoveryCannotDuplicateOwnedBillableSubmit(source: string): Promise<void> {
  const postResponse = deferred<{
    ok: boolean;
    status: number;
    json(): Promise<{ jobId: string }>;
  }>();
  const postBodies: Array<Record<string, unknown>> = [];
  let committedIdempotencyKey: string | null = null;
  let committedJobCount = 0;
  let operationsAllowed = true;
  const project = {
    projectId: "owned-submit-project",
    projectReady: true,
    projectInitialization: "ready",
    recovery: { status: "none" },
    projectStatus: "draft",
    activeJobId: null,
    activeExportJobId: null,
    previewMediaState: null,
    canRunProjectOperation: () => operationsAllowed,
    mode: "script",
    script: "render exactly once",
    clipUrl: "",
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
  const evaluatedModule = { exports: {} as Record<string, unknown> };
  const fakeReact: Record<string, unknown> = {};
  const factory = new Function(
    "require",
    "module",
    "exports",
    "fetch",
    "window",
    "document",
    "setInterval",
    "clearInterval",
    compileJobHook(source),
  );
  const fetchRuntime = async (url: string, init: Record<string, unknown> = {}) => {
    if (url !== "/api/videos/jobs" || init.method !== "POST") {
      throw new Error(`unexpected fetch while submit is pending: ${url}`);
    }
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    postBodies.push(body);
    const key = typeof body.idempotencyKey === "string" ? body.idempotencyKey : null;
    if (!committedIdempotencyKey) {
      committedIdempotencyKey = key;
      committedJobCount += 1;
      return postResponse.promise;
    }
    assert.equal(key, committedIdempotencyKey, "an ambiguous retry reuses the committed attempt key");
    return {
      ok: true,
      status: 200,
      async json() {
        return {
          jobId: "owned-job",
          idempotencyKey: key,
          idempotencyFingerprint: runtimeRequestFingerprint("preview", body),
        };
      },
    };
  };
  const requireMock = (specifier: string): unknown => {
    if (specifier === "react") return fakeReact;
    if (specifier === "./create-job-body") return createJobBodyModule;
    if (specifier === "./estimate") return estimateModule;
    if (specifier === "./ExpiredPreviewView") {
      return {
        mediaStateFromJobPoll: (state: unknown, fallback: unknown) => state ?? fallback,
        previewMediaStateAfterVideoError: (state: unknown) => state,
      };
    }
    if (specifier === "./export-edit-state") return exportEditStateModule;
    if (specifier === "@/lib/video-job-idempotency") {
      return {
        fingerprintVideoJobRequest: async (
          operation: "preview" | "export" | "broll-rerender",
          body: Record<string, unknown>,
        ) => runtimeRequestFingerprint(operation, body),
      };
    }
    if (specifier === "@/lib/provider-errors") {
      return { isProviderErrorCode: (value: unknown) => ["invalid_key", "quota", "rate_limit", "transient", "fatal"].includes(String(value)) };
    }
    if (specifier === "@/lib/authenticated-fetch") {
      return { authenticatedFetch: fetchRuntime };
    }
    if (specifier === "@/lib/client-polling") {
      return { createClientPoller: createImmediateClientPoller };
    }
    if (specifier === "@/lib/render-plan-preflight") return renderPlanPreflightModule;
    if (specifier === "@/lib/ai-spend-limits") return aiSpendLimitsModule;
    if (specifier === "@/lib/avatar-duration") return avatarDurationModule;
    if (specifier === "@/lib/heygen-avatar-engine") return { HEYGEN_ENGINE_INCOMPATIBLE_MESSAGE: "incompatible" };
    if (specifier === "@/lib/quota-error") return quotaErrorModule;
    if (specifier === "@/lib/broll-preferences") return brollPreferencesModule;
    throw new Error(`unhandled job hook import: ${specifier}`);
  };
  Object.assign(fakeReact, {
    useState: (...args: unknown[]) => runner.react.useState(args[0]),
    useRef: (...args: unknown[]) => runner.react.useRef(args[0]),
    useCallback: (...args: unknown[]) => runner.react.useCallback(
      args[0],
      args[1] as readonly unknown[],
    ),
    useEffect: (...args: unknown[]) => runner.react.useEffect(
      args[0] as () => void | (() => void),
      args[1] as readonly unknown[] | undefined,
    ),
  });
  factory(
    requireMock,
    evaluatedModule,
    evaluatedModule.exports,
    fetchRuntime,
    {
      localStorage: {
        getItem: () => null,
        setItem: () => undefined,
        removeItem: () => undefined,
      },
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    },
    browserDocumentMock(),
    () => ({}) as unknown,
    () => undefined,
  );
  const useV2Job = evaluatedModule.exports.useV2Job as (input: typeof project) => JobHook;
  const runner = new HookRunner(() => useV2Job(project));
  runner.mount();

  const first = runner.current.submit();
  for (let index = 0; index < 8 && postBodies.length === 0; index += 1) await Promise.resolve();
  runner.flush();
  assert.equal(runner.current.job.phase, "submitting", "the owned attempt is visibly pending");
  assert.equal(postBodies.length, 1, "the first confirmation creates one billable request");
  assert.equal(
    typeof postBodies[0].idempotencyKey,
    "string",
    "every billable attempt carries an explicit client idempotency key",
  );

  operationsAllowed = false;
  project.projectReady = false;
  project.recovery = { status: "conflict" } as typeof project.recovery;
  runner.rerender();
  operationsAllowed = true;
  project.projectReady = true;
  project.recovery = { status: "none" };
  runner.rerender();
  assert.equal(
    runner.current.job.phase,
    "submitting",
    "project resume effects cannot erase an owned in-flight submission",
  );

  const reconfirm = runner.current.submit();
  runner.flush();
  assert.equal(
    postBodies.length,
    1,
    "reconfirmation while the owned POST is pending creates zero second billable requests",
  );

  postResponse.reject(new Error("server committed but the response was lost"));
  const [firstResult, reconfirmResult] = await Promise.all([first, reconfirm]);
  runner.flush();
  assert.equal(firstResult.ok, false);
  assert.equal(reconfirmResult.ok, false);
  assert.equal(committedJobCount, 1, "the lost response still represents one committed server job");
  const retryResult = await runner.current.submit();
  runner.flush();
  assert.deepEqual(retryResult, { ok: true, warning: undefined });
  assert.equal(runner.current.job.phase, "rendering");
  assert.equal(postBodies.length, 2, "only the explicit retry sends another transport request");
  assert.deepEqual(postBodies[1], postBodies[0], "the ambiguous retry preserves the exact logical attempt body");
  assert.equal(committedJobCount, 1, "the idempotent replay resolves the first committed job without creating another");
}

function makeJobRuntimeProject(kind: "create" | "export") {
  return {
    projectId: "attempt-project-a",
    projectReady: true,
    projectInitialization: "ready",
    recovery: { status: "none" },
    projectStatus: kind === "export" ? "exporting" : "draft",
    activeJobId: (kind === "create" ? "baseline-preview-job" : "preview-source-job") as string | null,
    activeExportJobId: kind === "export" ? "baseline-export-job" : null,
    previewMediaState: null,
    canRunProjectOperation: () => true,
    mode: "script",
    script: "render one owned logical request",
    clipUrl: "",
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
}

function mountAttemptJobHook(
  source: string,
  project: ReturnType<typeof makeJobRuntimeProject>,
  fetchImpl: (url: string, init?: Record<string, unknown>) => Promise<unknown>,
  storedJobId: string | null = null,
  moduleOverrides: Record<string, unknown> = {},
  dispatched: Event[] = [],
): HookRunner<JobHook> {
  const evaluatedModule = { exports: {} as Record<string, unknown> };
  const fakeReact: Record<string, unknown> = {};
  const factory = new Function(
    "require",
    "module",
    "exports",
    "fetch",
    "window",
    "document",
    "setInterval",
    "clearInterval",
    compileJobHook(source),
  );
  const requireMock = (specifier: string): unknown => {
    if (specifier === "react") return fakeReact;
    if (Object.hasOwn(moduleOverrides, specifier)) return moduleOverrides[specifier];
    if (specifier === "./create-job-body") return createJobBodyModule;
    if (specifier === "./estimate") return estimateModule;
    if (specifier === "./ExpiredPreviewView") {
      return {
        mediaStateFromJobPoll: (state: unknown, fallback: unknown) => state ?? fallback,
        previewMediaStateAfterVideoError: (state: unknown) => state,
      };
    }
    if (specifier === "@/lib/video-job-idempotency") {
      return {
        fingerprintVideoJobRequest: async (
          operation: "preview" | "export" | "broll-rerender",
          body: Record<string, unknown>,
        ) => runtimeRequestFingerprint(operation, body),
      };
    }
    if (specifier === "@/lib/provider-errors") {
      return { isProviderErrorCode: (value: unknown) => ["invalid_key", "quota", "rate_limit", "transient", "fatal"].includes(String(value)) };
    }
    if (specifier === "@/lib/authenticated-fetch") {
      return { authenticatedFetch: fetchImpl };
    }
    if (specifier === "@/lib/client-polling") {
      return { createClientPoller: createImmediateClientPoller };
    }
    if (specifier === "@/lib/render-plan-preflight") return renderPlanPreflightModule;
    if (specifier === "@/lib/ai-spend-limits") return aiSpendLimitsModule;
    if (specifier === "@/lib/avatar-duration") return avatarDurationModule;
    if (specifier === "@/lib/heygen-avatar-engine") return { HEYGEN_ENGINE_INCOMPATIBLE_MESSAGE: "incompatible" };
    if (specifier === "@/lib/quota-error") return quotaErrorModule;
    if (specifier === "@/lib/broll-preferences") return brollPreferencesModule;
    if (specifier === "./export-edit-state") return exportEditStateModule;
    throw new Error(`unhandled attempt job hook import: ${specifier}`);
  };
  Object.assign(fakeReact, {
    useState: (...args: unknown[]) => runner.react.useState(args[0]),
    useRef: (...args: unknown[]) => runner.react.useRef(args[0]),
    useCallback: (...args: unknown[]) => runner.react.useCallback(
      args[0],
      args[1] as readonly unknown[],
    ),
    useEffect: (...args: unknown[]) => runner.react.useEffect(
      args[0] as () => void | (() => void),
      args[1] as readonly unknown[] | undefined,
    ),
  });
  factory(
    requireMock,
    evaluatedModule,
    evaluatedModule.exports,
    fetchImpl,
    {
      localStorage: {
        getItem: () => storedJobId,
        setItem: () => undefined,
        removeItem: () => undefined,
      },
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      dispatchEvent: (event: Event) => { dispatched.push(event); return true; },
    },
    browserDocumentMock(),
    () => ({}) as unknown,
    () => undefined,
  );
  const useV2Job = evaluatedModule.exports.useV2Job as (input: typeof project) => JobHook;
  const runner = new HookRunner(() => useV2Job(project));
  runner.mount();
  return runner;
}

export type CapturedCreateRequest = {
  /** The exact text that went over the wire. */
  text: string;
  /** The object it was written from. A key whose value is undefined is only visible here. */
  body: Record<string, unknown>;
  /** Everything the hook asked the server before it posted, in order. */
  asked: string[];
};

/** Presses the editor's own "create" for a project and hands back what it posts. Only the network is
 *  replaced: AutoMix weights, estimates and voices are the real ones, because the numbers count here. */
export async function captureCreateRequest(
  project: V2Project,
  options: { confirmedMeteredMinutes?: number; reusableAiSceneIndices?: number[] } = {},
): Promise<CapturedCreateRequest> {
  const asked: string[] = [];
  let text: string | null = null;
  let body: Record<string, unknown> | null = null;
  const answer = (payload: unknown) => ({ ok: true, status: 200, async json() { return payload; } });
  const runner = mountAttemptJobHook(
    jobSource,
    project as unknown as ReturnType<typeof makeJobRuntimeProject>,
    async (url, init = {}) => {
      if (url === "/api/videos/jobs" && init.method === "POST") {
        assert.equal(text, null, "one press posts one request");
        text = String(init.body);
        const posted = JSON.parse(text) as Record<string, unknown>;
        return answer({
          jobId: "captured-job",
          idempotencyKey: posted.idempotencyKey,
          idempotencyFingerprint: runtimeRequestFingerprint("preview", posted),
        });
      }
      if (url === "/api/videos/jobs/captured-job") return answer({ id: "captured-job", status: "queued" });
      asked.push(url);
      if (url.includes("/visual-context?")) {
        return answer({ reusableAiSceneIndices: options.reusableAiSceneIndices ?? [] });
      }
      throw new Error(`unexpected fetch while a create request is captured: ${url}`);
    },
    null,
    {
      "@/lib/video-job-idempotency": {
        fingerprintVideoJobRequest: async (
          operation: "preview" | "export" | "broll-rerender",
          requestBody: Record<string, unknown>,
        ) => {
          body = requestBody;
          return runtimeRequestFingerprint(operation, requestBody);
        },
      },
    },
  );
  const submit = runner.current.submit as (minutes?: number) => Promise<{ ok: boolean; message?: string }>;
  const result = await submit(options.confirmedMeteredMinutes);
  assert.deepEqual(result, { ok: true, warning: undefined }, "the captured request is accepted");
  runner.unmount();
  assert.ok(text !== null && body !== null, "the press posted a request");
  return { text, body, asked };
}

async function queuedPollSurfacesPosition(source: string): Promise<void> {
  const project = makeJobRuntimeProject("create");
  project.activeJobId = "queued-position-job";
  const runner = mountAttemptJobHook(source, project, async (url, init = {}) => {
    assert.equal(init.method, undefined);
    assert.equal(url, "/api/videos/jobs/queued-position-job");
    return {
      ok: true,
      status: 200,
      async json() {
        return {
          id: "queued-position-job",
          projectId: project.projectId,
          type: "create",
          status: "queued",
          currentStep: null,
          progress: 0,
          queuePosition: 4,
          errorMessage: null,
          errorCode: null,
          errorProvider: null,
        };
      },
    };
  });
  for (let index = 0; index < 8; index += 1) await Promise.resolve();
  runner.flush();
  assert.equal(
    runner.current.job.queuePosition,
    4,
    "a queued API response surfaces its 1-based queue position through the Editor V2 job state",
  );
  runner.unmount();
}

/** `watchForFinishedClip` counts the clip as opened, and needs to know which one it is. */
async function finishedJobSaysWhichClip(source: string): Promise<void> {
  const project = makeJobRuntimeProject("create");
  project.activeJobId = "finished-job";
  const dispatched: Event[] = [];
  const runner = mountAttemptJobHook(source, project, async () => ({
    ok: true,
    status: 200,
    async json() {
      return { id: "finished-job", projectId: project.projectId, type: "create", status: "done", currentStep: null, progress: 100, errorMessage: null, output: null };
    },
  }), null, {}, dispatched);
  for (let index = 0; index < 8; index += 1) await Promise.resolve();
  runner.flush();
  assert.deepEqual(
    dispatched.map((event) => [event.type, (event as CustomEvent).detail]),
    [["hero-first-clip-completed", { jobId: "finished-job", projectId: project.projectId, type: "create" }]],
    "a clip that finishes while its editor is open says which clip it is",
  );
  runner.unmount();
}

function failedExportRecoveryPayload(sourceJobId: string) {
  const correctedCaptions = [
    { text: "แต่กลางวันบ้านยังมีตู้เย็น", startMs: 0, endMs: 500 },
    { text: "ปั๊มน้ำ เราเตอร์", startMs: 500, endMs: 1_000 },
  ];
  return {
    sourceJobId,
    editSnapshot: {
      version: 1,
      videoUrl: "/api/renders/edited-broll.mp4",
      preview: {
        captions: correctedCaptions,
        config: { bgVideos: [{ src: "/api/renders/uploaded-replacement.mp4" }] },
        voiceUrl: "/api/audio/voice.mp3",
        audioDurationMs: 1_000,
      },
      captions: correctedCaptions,
      originalCaptions: [
        { text: "แต่กลางวันบ้านยังมีตู้", startMs: 0, endMs: 500 },
        { text: "เย็น ปั๊มน้ำ เราเตอร์", startMs: 500, endMs: 1_000 },
      ],
      subtitleConfig: {
        preset: "plain",
        effect: "none",
        fontFamily: "Kanit",
        bold: true,
        fontWeight: 900,
        fontSize: 80,
        textColor: "#FFFFFF",
        accentColor: "#FFE500",
        shadow: false,
        outline: false,
        outlineSize: 0,
        verticalPos: 82,
      },
      cardLen: "sentence",
      captionOverrides: {},
    },
  };
}

async function failedExportReturnsToLatestAdoptedBrollPreview(source: string): Promise<void> {
  const project = makeJobRuntimeProject("export");
  project.projectReady = false;
  project.projectStatus = "post";
  project.activeJobId = "stale-original-preview";
  project.activeExportJobId = null;
  const requestedUrls: string[] = [];
  const submittedBodies: Array<Record<string, unknown>> = [];

  const runner = mountAttemptJobHook(source, project, async (url, init = {}) => {
    requestedUrls.push(url);
    if (url === "/api/videos/jobs" && init.method === "POST") {
      const body = JSON.parse(String(init.body)) as Record<string, unknown>;
      submittedBodies.push(body);
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            jobId: "failed-export-after-broll",
            idempotencyKey: body.idempotencyKey,
            idempotencyFingerprint: runtimeRequestFingerprint("export", body),
          };
        },
      };
    }
    if (url === "/api/videos/jobs/failed-export-after-broll") {
      const body = submittedBodies[0];
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            id: "failed-export-after-broll",
            projectId: project.projectId,
            type: "export",
            status: "failed",
            currentStep: "burn",
            progress: 15,
            errorMessage: "export failed",
            errorCode: "export_failed",
            errorProvider: null,
            failedExportRecovery: failedExportRecoveryPayload("edited-broll-preview"),
            idempotencyKey: body.idempotencyKey,
            idempotencyFingerprint: runtimeRequestFingerprint("export", body),
          };
        },
      };
    }
    if (url === "/api/videos/jobs/edited-broll-preview") {
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            id: "edited-broll-preview",
            projectId: project.projectId,
            type: "create",
            status: "done",
            currentStep: "render",
            progress: 100,
            errorMessage: null,
            errorCode: null,
            errorProvider: null,
            output: {
              version: 2,
              videoUrl: "/api/renders/edited-broll.mp4",
              preview: {
                captions: [{ text: "same narration", startMs: 0, endMs: 1_000 }],
                config: { bgVideos: [{ src: "/api/renders/uploaded-replacement.mp4" }] },
                voiceUrl: "/api/audio/voice.mp3",
                audioDurationMs: 1_000,
              },
            },
          };
        },
      };
    }
    throw new Error(`unexpected failed-export recovery request: ${url}`);
  });

  runner.current.adoptJob({ id: "edited-broll-preview", projectId: project.projectId });
  runner.flush();
  const submitted = await runner.current.submitExport({
    sourceJobId: "edited-broll-preview",
    subtitleOverlayConfig: { captions: [{ text: "same narration", startMs: 0 }] },
    editorSnapshot: failedExportRecoveryPayload("edited-broll-preview").editSnapshot,
  });
  assert.equal(submitted.ok, true);
  for (let index = 0; index < 8; index += 1) await Promise.resolve();
  runner.flush();
  assert.equal(runner.current.job.phase, "failed", "the fixture reaches the reporter's failed-export screen");

  runner.current.resumeFailedExportPreview();
  for (let index = 0; index < 20; index += 1) {
    await Promise.resolve();
    runner.flush();
  }
  await new Promise<void>((resolve) => setImmediate(resolve));
  runner.flush();

  assert.equal(
    submittedBodies[0]?.sourceJobId,
    "edited-broll-preview",
    "the first export uses the applied B-roll preview",
  );
  assert.equal(
    runner.current.job.jobId,
    "edited-broll-preview",
    `back from a failed export restores the exact applied B-roll preview; requests=${JSON.stringify(requestedUrls)}`,
  );
  assert.ok(
    !requestedUrls.includes("/api/videos/jobs/stale-original-preview"),
    "failed-export recovery never polls the pre-edit project pointer",
  );
  assert.ok(
    !requestedUrls.includes("/api/videos/jobs/edited-broll-preview"),
    "validated failed-export recovery restores locally instead of polling stale source captions",
  );
  assert.deepEqual(
    runner.current.job.output?.preview?.captions?.map((caption) => caption.text),
    ["แต่กลางวันบ้านยังมีตู้เย็น", "ปั๊มน้ำ เราเตอร์"],
    "back from a failed export restores the exact corrected caption cards",
  );
  assert.deepEqual(
    runner.current.job.output?.preview?.config?.bgVideos,
    [{ src: "/api/renders/uploaded-replacement.mp4" }],
    "failed export recovery keeps the submitted B-roll preview together with caption edits",
  );
  runner.unmount();
}

async function failedExportRecoverySurvivesProjectReopen(source: string): Promise<void> {
  const project = makeJobRuntimeProject("export");
  project.projectStatus = "post";
  project.activeJobId = "stale-original-preview";
  project.activeExportJobId = "failed-export-to-reopen";
  const requestedUrls: string[] = [];
  const runner = mountAttemptJobHook(source, project, async (url) => {
    requestedUrls.push(url);
    assert.equal(url, "/api/videos/jobs/failed-export-to-reopen");
    return {
      ok: true,
      status: 200,
      async json() {
        return {
          id: "failed-export-to-reopen",
          projectId: project.projectId,
          type: "export",
          status: "failed",
          currentStep: "burn",
          progress: 80,
          errorMessage: "export failed",
          errorCode: "export_failed",
          errorProvider: null,
          failedExportRecovery: failedExportRecoveryPayload("edited-broll-preview"),
        };
      },
    };
  }, "failed-export-to-reopen");
  for (let index = 0; index < 12; index += 1) await Promise.resolve();
  runner.flush();
  assert.equal(runner.current.job.phase, "failed", "reopening a post project resumes its latest failed export");
  assert.deepEqual(requestedUrls, ["/api/videos/jobs/failed-export-to-reopen"]);

  runner.current.resumeFailedExportPreview();
  runner.flush();
  assert.equal(runner.current.job.jobId, "edited-broll-preview");
  assert.deepEqual(
    runner.current.job.output?.preview?.captions?.map((caption) => caption.text),
    ["แต่กลางวันบ้านยังมีตู้เย็น", "ปั๊มน้ำ เราเตอร์"],
    "reopening then returning to Post preserves the failed export's submitted captions",
  );
  runner.unmount();
}

async function runAttempt(
  runner: HookRunner<JobHook>,
  kind: "create" | "export",
): Promise<{ ok: boolean; message?: string }> {
  return kind === "create"
    ? runner.current.submit()
    : runner.current.submitExport({
        sourceJobId: "preview-source-job",
        subtitleOverlayConfig: { captions: [{ text: "hello", startMs: 0 }] },
      });
}

export async function unrelatedResumeAndProjectReplacementCannotReleaseAttempt(
  source: string,
  kind: "create" | "export",
): Promise<void> {
  const operation = kind === "create" ? "preview" : "export";
  const project = makeJobRuntimeProject(kind);
  const firstResponse = deferred<unknown>();
  const postBodies: Array<Record<string, unknown>> = [];
  let committedJobCount = 0;
  let committedKey: string | null = null;
  let committedFingerprint: string | null = null;
  const runner = mountAttemptJobHook(source, project, async (url, init = {}) => {
    if (url.startsWith("/api/videos/jobs/") && init.method !== "POST") {
      const resumedId = decodeURIComponent(url.slice("/api/videos/jobs/".length));
      const exact = resumedId === "owned-committed-job";
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            id: resumedId,
            projectId: exact ? "attempt-project-a" : project.projectId,
            type: kind === "export" ? "export" : "create",
            status: exact ? "queued" : "done",
            currentStep: null,
            progress: exact ? 0 : 100,
            errorMessage: null,
            idempotencyKey: exact ? committedKey : "unrelated-old-key",
            idempotencyFingerprint: exact ? committedFingerprint : "unrelated-old-fingerprint",
            output: exact ? null : { videoUrl: "/old.mp4" },
          };
        },
      };
    }
    assert.equal(url, "/api/videos/jobs");
    assert.equal(init.method, "POST");
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    postBodies.push(body);
    const key = String(body.idempotencyKey);
    const fingerprint = runtimeRequestFingerprint(operation, body);
    if (!committedKey) {
      committedKey = key;
      committedFingerprint = fingerprint;
      committedJobCount += 1;
      return firstResponse.promise;
    }
    assert.equal(key, committedKey, `${kind} retry reuses the response-lost key`);
    assert.equal(fingerprint, committedFingerprint, `${kind} retry reuses the exact request fingerprint`);
    return {
      ok: true,
      status: 200,
      async json() {
        return {
          jobId: "owned-committed-job",
          status: "queued",
          idempotencyKey: key,
          idempotencyFingerprint: fingerprint,
          idempotentReplay: true,
        };
      },
    };
  });
  for (let index = 0; index < 8; index += 1) await Promise.resolve();
  runner.flush();

  const first = runAttempt(runner, kind);
  for (let index = 0; index < 8 && postBodies.length === 0; index += 1) await Promise.resolve();
  assert.equal(postBodies.length, 1, `${kind} sends the initial owned POST`);
  firstResponse.reject(new Error("server committed but response was lost"));
  assert.equal((await first).ok, false);
  runner.flush();

  project.projectId = "attempt-project-b";
  project.activeJobId = "replacement-preview-job";
  project.activeExportJobId = kind === "export" ? "replacement-export-job" : null;
  runner.rerender();
  for (let index = 0; index < 8; index += 1) await Promise.resolve();
  runner.flush();
  const replacementAttempt = await runAttempt(runner, kind);
  assert.equal(replacementAttempt.ok, false, `${kind} attempt cannot be rebound to a replacement project`);
  assert.equal(postBodies.length, 1, `${kind} replacement project sends no old logical request`);

  project.projectId = "attempt-project-a";
  project.activeJobId = kind === "create" ? "baseline-preview-job" : "preview-source-job";
  project.activeExportJobId = kind === "export" ? "baseline-export-job" : null;
  runner.rerender();
  for (let index = 0; index < 8; index += 1) await Promise.resolve();
  runner.flush();
  const retry = await runAttempt(runner, kind);
  runner.flush();
  assert.deepEqual(retry, kind === "create" ? { ok: true, warning: undefined } : { ok: true }, `${kind} exact retry resolves the committed job`);
  assert.equal(postBodies.length, 2, `${kind} sends only one explicit retry transport`);
  assert.deepEqual(postBodies[1], postBodies[0], `${kind} retry preserves the full logical body`);
  assert.equal(committedJobCount, 1, `${kind} unrelated resumes and project replacement cannot duplicate creation`);
}

export async function mutableLimitCannotReleaseAttempt(
  source: string,
  kind: "create" | "export",
): Promise<void> {
  const operation = kind === "create" ? "preview" : "export";
  const project = makeJobRuntimeProject(kind);
  project.activeJobId = null;
  project.activeExportJobId = null;
  project.projectStatus = "draft";
  const postBodies: Array<Record<string, unknown>> = [];
  const runner = mountAttemptJobHook(source, project, async (url, init = {}) => {
    if (url.startsWith("/api/videos/jobs/") && init.method !== "POST") {
      const id = decodeURIComponent(url.slice("/api/videos/jobs/".length));
      const body = postBodies[1];
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            id,
            projectId: project.projectId,
            type: kind === "export" ? "export" : "create",
            status: "queued",
            currentStep: null,
            progress: 0,
            errorMessage: null,
            idempotencyKey: body?.idempotencyKey,
            idempotencyFingerprint: body ? runtimeRequestFingerprint(operation, body) : null,
          };
        },
      };
    }
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    postBodies.push(body);
    if (postBodies.length === 1) {
      const quota = kind === "export";
      return {
        ok: false,
        status: quota ? 403 : 429,
        async json() {
          return quota
            ? { error: "quota_exceeded", message: "plan quota changed" }
            : { error: "too_many_jobs", message: "render cap is saturated" };
        },
      };
    }
    const fingerprint = runtimeRequestFingerprint(operation, body);
    return {
      ok: true,
      status: 200,
      async json() {
        return {
          jobId: `limit-retry-${kind}`,
          status: "queued",
          idempotencyKey: body.idempotencyKey,
          idempotencyFingerprint: fingerprint,
        };
      },
    };
  });
  const limited = await runAttempt(runner, kind);
  runner.flush();
  assert.equal(limited.ok, false, `${kind} exposes the mutable limit response`);
  const retry = await runAttempt(runner, kind);
  runner.flush();
  assert.deepEqual(retry, kind === "create" ? { ok: true, warning: undefined } : { ok: true }, `${kind} retries after mutable capacity changes`);
  assert.equal(postBodies.length, 2);
  assert.equal(
    postBodies[1].idempotencyKey,
    postBodies[0].idempotencyKey,
    `${kind} mutable limit preserves the owned key`,
  );
  assert.deepEqual(postBodies[1], postBodies[0], `${kind} mutable limit preserves the full body`);
}

export async function matchingPollReleasesAttempt(
  source: string,
  kind: "create" | "export",
): Promise<void> {
  const operation = kind === "create" ? "preview" : "export";
  const project = makeJobRuntimeProject(kind);
  project.activeJobId = null;
  project.activeExportJobId = null;
  project.projectStatus = "draft";
  const lostResponse = deferred<unknown>();
  const postBodies: Array<Record<string, unknown>> = [];
  let committedKey = "";
  let committedFingerprint = "";
  const runner = mountAttemptJobHook(source, project, async (url, init = {}) => {
    if (url.startsWith("/api/videos/jobs/") && init.method !== "POST") {
      const id = decodeURIComponent(url.slice("/api/videos/jobs/".length));
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            id,
            projectId: "attempt-project-a",
            type: kind === "export" ? "export" : "create",
            status: "queued",
            currentStep: null,
            progress: 0,
            errorMessage: null,
            idempotencyKey: committedKey,
            idempotencyFingerprint: committedFingerprint,
          };
        },
      };
    }
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    postBodies.push(body);
    const fingerprint = runtimeRequestFingerprint(operation, body);
    if (postBodies.length === 1) {
      committedKey = String(body.idempotencyKey);
      committedFingerprint = fingerprint;
      return lostResponse.promise;
    }
    return {
      ok: true,
      status: 200,
      async json() {
        return {
          jobId: `new-after-exact-poll-${kind}`,
          status: "queued",
          idempotencyKey: body.idempotencyKey,
          idempotencyFingerprint: fingerprint,
        };
      },
    };
  });
  const first = runAttempt(runner, kind);
  for (let index = 0; index < 8 && postBodies.length === 0; index += 1) await Promise.resolve();
  lostResponse.reject(new Error("committed response lost"));
  assert.equal((await first).ok, false);
  runner.flush();

  if (kind === "export") {
    project.projectStatus = "exporting";
    project.activeExportJobId = "exact-polled-export";
  } else {
    project.activeJobId = "exact-polled-preview";
  }
  runner.rerender();
  for (let index = 0; index < 8; index += 1) await Promise.resolve();
  runner.flush();

  project.projectId = "attempt-project-b";
  project.projectStatus = "draft";
  project.activeJobId = null;
  project.activeExportJobId = null;
  runner.rerender();
  const nextProjectAttempt = await runAttempt(runner, kind);
  runner.flush();
  assert.deepEqual(nextProjectAttempt, kind === "create" ? { ok: true, warning: undefined } : { ok: true }, `${kind} exact polled identity releases the old descriptor`);
  assert.equal(postBodies.length, 2, `${kind} can create a new-project request after exact poll evidence`);
  assert.notEqual(
    postBodies[1].idempotencyKey,
    postBodies[0].idempotencyKey,
    `${kind} new project owns a fresh key only after exact poll evidence`,
  );
}

async function recoveryCannotReleaseShellReceiptAttempt(): Promise<void> {
  const ownedSubmit = deferred<{ ok: boolean }>();
  let submitCalls = 0;
  let lifecycleAllowed = true;
  let currentProject = makeShellProject("receipt-project", () => lifecycleAllowed);
  const navigations: string[] = [];
  const { runner, marker } = mountEditorShell({
    getProject: () => currentProject,
    submit: () => {
      submitCalls += 1;
      return ownedSubmit.promise;
    },
    fetch: async () => ({ ok: true, async json() { return { projects: [] }; } }),
    navigations,
  });
  const find = (type: unknown) => runtimeNodes(runner.current).find((node) => node.type === type);

  const stepOne = find(marker("Step1Script"));
  assert.ok(stepOne, "actual shell renders step one");
  (stepOne.props.onNext as () => void)();
  runner.flush();
  const stepTwo = find(marker("Step2Elements"));
  assert.ok(stepTwo, "actual shell advances to step two");
  await (stepTwo.props.onRender as () => Promise<void>)();
  runner.flush();
  let receipt = find(marker("RenderReceiptDialog"));
  assert.ok(receipt && receipt.props.open === true, "actual receipt opens before confirmation");
  (receipt.props.onConfirm as () => void)();
  runner.flush();
  assert.equal(submitCalls, 1, "the first shell confirmation owns one submission");

  lifecycleAllowed = false;
  currentProject = {
    ...currentProject,
    projectReady: false,
    recovery: { status: "conflict" },
    canRunProjectOperation: () => lifecycleAllowed,
  };
  runner.rerender();
  lifecycleAllowed = true;
  currentProject = {
    ...currentProject,
    projectReady: true,
    recovery: { status: "none" },
    canRunProjectOperation: () => lifecycleAllowed,
  };
  runner.rerender();

  const recoveredStepTwo = find(marker("Step2Elements"));
  assert.ok(recoveredStepTwo, "the recovered shell returns to the editor");
  await (recoveredStepTwo.props.onRender as () => Promise<void>)();
  runner.flush();
  receipt = find(marker("RenderReceiptDialog"));
  assert.ok(receipt && receipt.props.open === true, "the recovered shell can expose the owned receipt");
  assert.equal(
    receipt.props.submitting,
    true,
    "the recovered receipt still reflects the first owned confirmation",
  );
  (receipt.props.onConfirm as () => void)();
  runner.flush();
  assert.equal(
    submitCalls,
    1,
    "reconfirming the actual shell while its first POST is pending creates zero second attempts",
  );

  ownedSubmit.resolve({ ok: true });
  await settleShell(runner);
  assert.equal(submitCalls, 1, "the first shell attempt owns completion after recovery");
  assert.deepEqual(navigations, []);
}

async function runOwnedArchiveCompletionScenario(
  replaceProjectWhilePending: boolean,
  includeNextProject = true,
): Promise<string[]> {
  const deleteResponse = deferred<{
    ok: boolean;
    status: number;
    json(): Promise<{ ok: true }>;
  }>();
  let lifecycleAllowed = true;
  let currentProject = makeShellProject("archived-project", () => lifecycleAllowed);
  const navigations: string[] = [];
  const projects = [
    { id: "archived-project", title: "Archived", status: "draft" },
    ...(includeNextProject ? [{ id: "next-project", title: "Next", status: "draft" }] : []),
  ];
  const { runner, marker } = mountEditorShell({
    getProject: () => currentProject,
    submit: async () => ({ ok: true }),
    fetch: async (url, init = {}) => {
      if (url === "/api/editor-projects") {
        return { ok: true, async json() { return { projects }; } };
      }
      if (url === "/api/editor-projects/archived-project" && init.method === "DELETE") {
        return deleteResponse.promise;
      }
      throw new Error(`unexpected archive shell fetch: ${url}`);
    },
    navigations,
  });
  const find = (type: unknown, predicate: (node: RuntimeNode) => boolean = () => true) => (
    runtimeNodes(runner.current).find((node) => node.type === type && predicate(node))
  );
  const menu = find(marker("DropdownMenu"));
  assert.ok(menu, "actual shell renders the controlled project menu");
  (menu.props.onOpenChange as (open: boolean) => void)(true);
  runner.flush();
  await settleShell(runner);
  const deleteButton = find("button", (node) => node.props["aria-label"] === "นำโปรเจกต์ออกจากรายการ");
  assert.ok(deleteButton, "actual project row exposes delete");
  (deleteButton.props.onClick as (event: { preventDefault(): void; stopPropagation(): void }) => void)({
    preventDefault() {},
    stopPropagation() {},
  });
  runner.flush();
  const action = find(marker("AlertDialogAction"), (node) => (
    typeof node.props.className === "string" && node.props.className.includes("bg-red-600")
  ));
  assert.ok(action, "actual shell opens delete confirmation");
  (action.props.onClick as (event: { preventDefault(): void }) => void)({ preventDefault() {} });
  runner.flush();

  if (replaceProjectWhilePending) {
    currentProject = makeShellProject("replacement-project", () => lifecycleAllowed);
  } else {
    lifecycleAllowed = false;
    currentProject = {
      ...currentProject,
      projectReady: false,
      recovery: { status: "conflict" },
      canRunProjectOperation: () => lifecycleAllowed,
    };
  }
  runner.rerender();
  deleteResponse.resolve({
    ok: true,
    status: 200,
    async json() { return { ok: true }; },
  });
  await settleShell(runner);
  await settleShell(runner);
  return navigations;
}

async function archiveCompletionOwnsDeterministicTransition(): Promise<void> {
  const recoveredNavigations = await runOwnedArchiveCompletionScenario(false);
  assert.equal(
    recoveredNavigations.length,
    1,
    "an owned successful archive transitions away even if recovery opened while DELETE was pending",
  );
  assert.match(
    recoveredNavigations[0],
    /projectId=next-project/,
    "owned archive completion opens the deterministic remaining project",
  );

  const emptyNavigations = await runOwnedArchiveCompletionScenario(false, false);
  assert.equal(emptyNavigations.length, 1, "owned archive completion leaves no archived project stuck when none remain");
  assert.equal(
    new URL(emptyNavigations[0], "https://example.test").searchParams.get("empty"),
    "1",
    "the empty-project transition opens an explicit unpersisted empty state",
  );

  const staleNavigations = await runOwnedArchiveCompletionScenario(true);
  assert.deepEqual(
    staleNavigations,
    [],
    "a stale archive completion cannot transition a replacement project",
  );
}

export async function archiveUnmountInvalidatesLateCompletion(): Promise<void> {
  const deleteResponse = deferred<{
    ok: boolean;
    status: number;
    json(): Promise<{ ok: true }>;
  }>();
  let recentProjectFetches = 0;
  let completeArchivedProjectCalls = 0;
  const currentProject = {
    ...makeShellProject("archive-unmount-project", () => true),
    completeArchivedProject: () => {
      completeArchivedProjectCalls += 1;
      return true;
    },
  };
  const navigations: string[] = [];
  const { runner, marker } = mountEditorShell({
    getProject: () => currentProject,
    submit: async () => ({ ok: true }),
    fetch: async (url, init = {}) => {
      if (url === "/api/editor-projects") {
        recentProjectFetches += 1;
        return {
          ok: true,
          async json() {
            return {
              projects: [
                { id: "archive-unmount-project", title: "Archived", status: "draft" },
                { id: "archive-unmount-next", title: "Next", status: "draft" },
              ],
            };
          },
        };
      }
      if (url === "/api/editor-projects/archive-unmount-project" && init.method === "DELETE") {
        return deleteResponse.promise;
      }
      throw new Error(`unexpected unmount archive fetch: ${url}`);
    },
    navigations,
  });
  const find = (type: unknown, predicate: (node: RuntimeNode) => boolean = () => true) => (
    runtimeNodes(runner.current).find((node) => node.type === type && predicate(node))
  );
  const menu = find(marker("DropdownMenu"));
  assert.ok(menu, "actual shell renders the project menu for the unmount case");
  (menu.props.onOpenChange as (open: boolean) => void)(true);
  runner.flush();
  await settleShell(runner);
  const deleteButton = find("button", (node) => node.props["aria-label"] === "นำโปรเจกต์ออกจากรายการ");
  assert.ok(deleteButton, "actual shell exposes archive before unmount");
  (deleteButton.props.onClick as (event: { preventDefault(): void; stopPropagation(): void }) => void)({
    preventDefault() {},
    stopPropagation() {},
  });
  runner.flush();
  const action = find(marker("AlertDialogAction"), (node) => (
    typeof node.props.className === "string" && node.props.className.includes("bg-red-600")
  ));
  assert.ok(action, "actual shell confirms archive before unmount");
  (action.props.onClick as (event: { preventDefault(): void }) => void)({ preventDefault() {} });
  runner.flush();
  const recentFetchesBeforeUnmount = recentProjectFetches;
  runner.unmount();
  deleteResponse.resolve({
    ok: true,
    status: 200,
    async json() { return { ok: true }; },
  });
  for (let index = 0; index < 12; index += 1) await Promise.resolve();
  assert.deepEqual({
    recentFetchDelta: recentProjectFetches - recentFetchesBeforeUnmount,
    completeArchivedProjectCalls,
    navigations,
    stateUpdatesAfterUnmount: runner.stateUpdatesAfterUnmount,
  }, {
    recentFetchDelta: 0,
    completeArchivedProjectCalls: 0,
    navigations: [],
    stateUpdatesAfterUnmount: 0,
  }, "a late DELETE success is inert after the actual editor shell unmounts");
}

async function jobsRouteReplaysSameUserIdempotentJob(source: string): Promise<void> {
  const evaluatedModule = { exports: {} as Record<string, unknown> };
  const replayQueries: Array<Record<string, unknown>> = [];
  let createCalls = 0;
  class KeyRequiredError extends Error {}
  class BrandAssetError extends Error {
    code = "brand_error";
    status = 400;
  }
  const requireMock = (specifier: string): unknown => {
    if (specifier === "next/server") {
      return {
        NextResponse: {
          json: (body: unknown, init: { status?: number } = {}) => new Response(
            JSON.stringify(body),
            { status: init.status ?? 200, headers: { "Content-Type": "application/json" } },
          ),
        },
      };
    }
    if (specifier === "@/lib/clerk-auth") {
      return {
        getCurrentUser: async () => ({
          id: "route-user",
          role: "USER",
          plan: "PRO",
          ttsProvider: "gemini",
          pexelsKey: "pexels",
          pixabayKey: null,
          elevenlabsKey: null,
          elevenlabsVoiceId: null,
        }),
      };
    }
    if (specifier === "@/lib/prisma") {
      return {
        prisma: {
          videoJob: {
            count: async () => 0,
            findFirst: async (query: { where: Record<string, unknown> }) => {
              replayQueries.push(query.where);
              return query.where.userId === "route-user"
                && query.where.idempotencyKey === "committed-route-key"
                ? { id: "committed-route-job", status: "queued" }
                : null;
            },
          },
          editorProject: { updateMany: async () => ({ count: 1 }) },
        },
      };
    }
    if (specifier === "@/lib/mcp/video-job") {
      return {
        createVideoJob: async () => {
          createCalls += 1;
          throw Object.assign(new Error("duplicate"), { code: "P2002" });
        },
        parseVideoJobOutput: () => null,
        VIDEO_JOB_INFLIGHT_STATUSES: ["queued", "processing", "waiting_provider", "waiting_import"],
      };
    }
    if (specifier === "@/lib/usage-limits") return { checkClipQuota: async () => ({ allowed: true }) };
    if (specifier === "@/lib/gemini-key") return { resolveGeminiKey: () => "key", KeyRequiredError };
    if (specifier === "@/lib/key-crypto") return { decryptKey: (value: string) => value };
    if (specifier === "@/lib/key-preflight") {
      return {
        preflightElevenLabs: async () => undefined,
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
        heygenLookEngineCompatibility: () => "unknown",
      };
    }
    if (specifier === "@/lib/mcp/avatar-steps") return { resolveAvatarRequest: () => ({ kind: "none" }) };
    if (specifier === "@/lib/avatar-preset") return { getAvatarPreset: async () => null, resolveAvatarLayout: () => null };
    if (specifier === "@/lib/kie-image-guards") return { resolveKieImageAccess: () => ({ kiePaidUnlocked: false }) };
    if (specifier === "@/lib/automix-weights") return { parseAutoMixWeights: () => null };
    if (specifier === "@/lib/automix-plan") return automixPlanModule;
    if (specifier === "@/lib/cutaway-plan") return cutawayPlanModule;
    if (specifier === "@/lib/broll-preferences") {
      return { normalizeBrollRegionPreference: () => null, normalizeBrollVisualStyle: () => null };
    }
    if (specifier === "@/lib/editor-projects") {
      return {
        assertCurrentEditorExportSource: async () => undefined,
        assertEditorProjectOwner: async () => null,
      };
    }
    if (specifier === "@/lib/broll-rerender") return { validateWindowEdits: () => ({ error: "unused" }) };
    if (specifier === "@/lib/brand-assets.server") return { BrandAssetError };
    if (specifier === "@/lib/logo-export.server") {
      return { createDurableExportWithStagedLogo: async () => { throw new Error("unused"); } };
    }
    if (specifier === "@/lib/editor-export-enqueue") {
      return {
        enqueueEditorExport: async () => { throw new Error("unused"); },
        enqueueBrollRerender: async () => { throw new Error("unused"); },
      };
    }
    if (specifier === "@/lib/runpod-image-cost.server") {
      return { getRunpodImageCostSnapshot: async () => ({ admitted: true }) };
    }
    if (specifier === "@/lib/render-plan-preflight") return renderPlanPreflightModule;
    if (specifier === "@/lib/ai-spend-limits") return aiSpendLimitsModule;
    if (specifier === "@/lib/avatar-duration") return avatarDurationModule;
    if (specifier === "@/lib/quota-error") return quotaErrorModule;
    // PR-A fix round: jobs/route.ts now imports MAX_PENDING_EDIT_REVISION instead of
    // hardcoding its own copy of the bound. pending-edit-draft.ts pulls in prisma/video-job/
    // headline-hook/etc., none of which this scenario exercises, so stub just the constant
    // the route actually uses (kept byte-equal to the real module's value).
    if (specifier === "@/lib/mcp/pending-edit-draft") return { MAX_PENDING_EDIT_REVISION: 2_147_483_646 };
    if (specifier === "@/lib/background-music") return backgroundMusicPure;
    if (specifier === "@/lib/tts-pace") return ttsPaceModule;
    if (specifier === "@/lib/presenter-tighten") return presenterTightenModule;
    if (specifier === "@/lib/broll-window-style") return brollWindowStyleModule;
    if (specifier === "@/lib/style-pack-catalog") return stylePackCatalogModule;
    if (specifier === "@/lib/transition-sfx") return transitionSfxModule;
    if (specifier === "@/lib/motion-broll-catalog") return motionBrollCatalogModule;
    if (specifier === "@/lib/story-director-planner") return storyDirectorPlannerModule;
    if (specifier === "@/lib/editor-style-preset-contract") return editorStylePresetContract;
    if (specifier === "@/lib/mcp/orchestrator-steps") return orchestratorSteps;
    if (specifier === "@/lib/style-community-window-overrides") return styleCommunityWindowOverridesModule;
    throw new Error(`unhandled jobs route import: ${specifier}`);
  };
  const factory = new Function("require", "module", "exports", compileJobsRoute(source));
  factory(requireMock, evaluatedModule, evaluatedModule.exports);
  const POST = evaluatedModule.exports.POST as (request: Request) => Promise<Response>;
  const response = await POST(new Request("https://example.test/api/videos/jobs", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      idempotencyKey: "committed-route-key",
      script: "same logical attempt",
      voiceProvider: "gemini",
    }),
  }));
  assert.equal(response.status, 200, "same-user P2002 resolves as an idempotent replay");
  assert.deepEqual(await response.json(), {
    jobId: "committed-route-job",
    status: "queued",
    idempotentReplay: true,
  });
  assert.equal(createCalls, 1, "the route attempts no second durable create after P2002");
  assert.deepEqual(replayQueries, [{
    userId: "route-user",
    idempotencyKey: "committed-route-key",
  }], "the replay lookup is scoped to the authenticated user and exact key");
}

type RouteReplayRow = {
  id: string;
  status: string;
  idempotencyKey: string;
  idempotencyFingerprint: string | null;
};

async function runExactReplayRouteScenario(input: {
  body: Record<string, unknown>;
  persistedRow?: RouteReplayRow | null;
  persistedRowUserId?: string;
  persistedAfterCreate?: RouteReplayRow | null;
  createThrowsP2002?: boolean;
  failOnMutableGate?: boolean;
  /** rows ที่ legacy prefix scan จะเจอ (คือประวัติ attempt ของ fingerprint นี้) */
  legacyRows?: LegacyVideoJobAttemptRow[];
}) {
  const evaluatedModule = { exports: {} as Record<string, unknown> };
  const replayQueries: Array<Record<string, unknown>> = [];
  const legacyScanQueries: Array<Record<string, unknown>> = [];
  const createCalls: Array<{
    idempotencyKey: string | undefined;
    options: Record<string, unknown>;
  }> = [];
  const mutableTouches: string[] = [];
  let lookupCount = 0;
  class KeyRequiredError extends Error {}
  class BrandAssetError extends Error {
    code = "brand_error";
    status = 400;
  }
  class RenderDeployDrainError extends Error {}
  class VideoJobFundingError extends Error {
    remainingMinutes = 0;
  }
  const touchMutable = (name: string) => {
    mutableTouches.push(name);
    if (input.failOnMutableGate) throw new Error(`mutable gate touched before replay: ${name}`);
  };
  const operation = input.body.mode === "export"
    ? "export"
    : input.body.mode === "broll-rerender"
      ? "broll-rerender"
      : "preview";
  const expectedFingerprint = runtimeRequestFingerprint(operation, input.body);
  const requireMock = (specifier: string): unknown => {
    if (specifier === "next/server") {
      return {
        NextResponse: {
          json: (body: unknown, init: { status?: number } = {}) => new Response(
            JSON.stringify(body),
            { status: init.status ?? 200, headers: { "Content-Type": "application/json" } },
          ),
        },
      };
    }
    if (specifier === "@/lib/clerk-auth") {
      return {
        getCurrentUser: async () => ({
          id: "route-user",
          role: "USER",
          plan: "PRO",
          ttsProvider: "gemini",
          pexelsKey: "pexels",
          pixabayKey: null,
          elevenlabsKey: null,
          elevenlabsVoiceId: null,
        }),
      };
    }
    if (specifier === "@/lib/video-job-idempotency") {
      return {
        fingerprintVideoJobRequest: async (
          kind: "preview" | "export" | "broll-rerender",
          body: Record<string, unknown>,
        ) => runtimeRequestFingerprint(kind, body),
        videoJobOperationKind: (body: Record<string, unknown>) => body.mode === "export"
          ? "export"
          : body.mode === "broll-rerender"
            ? "broll-rerender"
            : "preview",
        // คีย์ legacy ใช้ของจริง — ถ้า stub เป็นค่าคงที่ การ์ดเรื่อง "body ต่างกันต้องคนละคีย์"
        // และการหมุน attempt จะกลายเป็นเทสต์ที่ไม่ได้ทดสอบอะไร
        legacyVideoJobKeyPrefix,
        resolveLegacyVideoJobAttemptKey,
      };
    }
    if (specifier === "@/lib/prisma") {
      return {
        prisma: {
          videoJob: {
            count: async () => {
              touchMutable("inflight-count");
              return 0;
            },
            findFirst: async (query: { where: Record<string, unknown> }) => {
              replayQueries.push(query.where);
              lookupCount += 1;
              const candidate = lookupCount === 1
                ? (input.persistedRow ?? null)
                : (input.persistedAfterCreate ?? input.persistedRow ?? null);
              if (
                query.where.userId !== "route-user"
                || candidate?.idempotencyKey !== query.where.idempotencyKey
              ) return null;
              if (input.persistedRowUserId && input.persistedRowUserId !== query.where.userId) {
                return null;
              }
              return candidate;
            },
            findMany: async (query: { where: Record<string, unknown> }) => {
              legacyScanQueries.push(query.where);
              const prefix = (query.where.idempotencyKey as { startsWith?: string })?.startsWith ?? "";
              if (query.where.userId !== "route-user") return [];
              if (input.persistedRowUserId && input.persistedRowUserId !== query.where.userId) return [];
              return (input.legacyRows ?? []).filter((row) => (
                (row.idempotencyKey ?? "").startsWith(prefix)
              ));
            },
            findUnique: async () => {
              touchMutable("source-job");
              return null;
            },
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
          if (input.createThrowsP2002) {
            throw Object.assign(new Error("duplicate"), { code: "P2002" });
          }
          return { id: "new-route-job", status: "queued" };
        },
        parseVideoJobOutput: () => null,
        VideoJobFundingError,
        VIDEO_JOB_INFLIGHT_STATUSES: ["queued", "processing", "waiting_provider", "waiting_import"],
      };
    }
    if (specifier === "@/lib/minute-limits") {
      return { minutesFromSeconds: () => 1 };
    }
    if (specifier === "@/app/(dashboard)/video-editor/_v2/estimate") {
      return {
        estimateClipSecV2: () => 60,
        estimateScriptPacedDurationSec: () => 60,
        estimateScriptMeteredMinutes: () => 1,
      };
    }
    if (specifier === "@/lib/usage-limits") {
      return {
        checkClipQuota: async () => {
          touchMutable("quota");
          return { allowed: true };
        },
      };
    }
    if (specifier === "@/lib/gemini-key") return { resolveGeminiKey: () => "key", KeyRequiredError };
    if (specifier === "@/lib/key-crypto") return { decryptKey: (value: string) => value };
    if (specifier === "@/lib/key-preflight") {
      return {
        preflightElevenLabs: async () => undefined,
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
        heygenLookEngineCompatibility: () => "unknown",
      };
    }
    if (specifier === "@/lib/mcp/avatar-steps") return { resolveAvatarRequest: () => ({ kind: "none" }) };
    if (specifier === "@/lib/avatar-preset") {
      return {
        getAvatarPreset: async () => {
          touchMutable("avatar-preset");
          return null;
        },
        resolveAvatarLayout: () => null,
      };
    }
    if (specifier === "@/lib/kie-image-guards") return { resolveKieImageAccess: () => ({ kiePaidUnlocked: false }) };
    if (specifier === "@/lib/automix-weights") return { parseAutoMixWeights: () => null };
    if (specifier === "@/lib/automix-plan") return automixPlanModule;
    if (specifier === "@/lib/cutaway-plan") return cutawayPlanModule;
    if (specifier === "@/lib/broll-preferences") {
      return { normalizeBrollRegionPreference: () => null, normalizeBrollVisualStyle: () => null };
    }
    if (specifier === "@/lib/editor-projects") {
      return {
        assertCurrentEditorExportSource: async () => undefined,
        assertEditorProjectOwner: async (_userId: string, projectId: string) => {
          touchMutable("project-owner");
          return projectId;
        },
      };
    }
    if (specifier === "@/lib/broll-rerender") return { validateWindowEdits: () => ({ error: "unused" }) };
    if (specifier === "@/lib/brand-assets.server") return { BrandAssetError };
    if (specifier === "@/lib/logo-export.server") {
      return {
        createDurableExportWithStagedLogo: async () => {
          touchMutable("trusted-logo-staging");
          throw new Error("unused");
        },
      };
    }
    if (specifier === "@/lib/render-deploy-drain") {
      return {
        assertRenderEnqueueOpen: async () => touchMutable("deploy-drain"),
        RenderDeployDrainError,
      };
    }
    if (specifier === "@/lib/omnivoice") {
      return {
        checkOmniVoiceReady: async () => null,
        isOmniVoiceUserAllowed: () => false,
        isValidOmniVoiceId: () => false,
        OmniVoiceConfigError: class OmniVoiceConfigError extends Error {},
        omnivoiceConfig: {},
      };
    }
    if (specifier === "@/lib/omnivoice-limits") return { omnivoiceScriptCharCapForPlan: () => 0 };
    if (specifier === "@/lib/hero-voice-speech") {
      return { prepareHeroVoiceSpeech: async () => { throw new Error("unused"); } };
    }
    if (specifier === "@/lib/internal-ai-access") {
      return {
        HERO_AI_IMAGE_PLAN_REQUIRED_RESPONSE: { status: 403, body: { error: "payment_required" } },
        HERO_AI_IMAGE_ALLOWANCE_EXHAUSTED_RESPONSE: { status: 403, body: { error: "allowance_exhausted" } },
        resolveHeroAiImageAccess: async () => ({ canUse: true, reason: "eligible" }),
        isInternalAiBetaEnabledFor: () => false,
        isInternalAiTester: () => false,
      };
    }
    if (specifier === "@/lib/ai-image-policy") return { AI_IMAGE_MODELS: new Set<string>() };
    if (specifier === "@/lib/image-generation-provider.server") {
      return { describeImageOffer: () => null };
    }
    if (specifier === "@/lib/hero-image-route-policy") {
      return { isHeroRunpodRoute: () => false, usesCustomRunpodEndpoint: () => false };
    }
    if (specifier === "@/lib/runpod-image-cost.server") {
      return { getRunpodImageCostSnapshot: async () => ({ admitted: true }) };
    }
    if (specifier === "@/lib/headline-hook") return headlineHookModule;
    if (specifier === "@/lib/look") return lookModule;
    if (specifier === "@/lib/broll-fill-yourself") return brollFillYourselfModule;
    if (specifier === "@/lib/editor-export-snapshot") {
      return { createEditorExportSnapshot: () => null };
    }
    if (specifier === "@/lib/brand-visual-rollout.server") {
      return {
        resolveBrandVisualAccess: async () => ({ canUse: false, reason: "disabled" }),
        // Wave 1b: the route also asks whether the account owns the Brand
        // LIBRARY, so a pinned project can carry its look into the job. This
        // harness replays the no-pin posture (projectHasPersistedVisualPin is
        // stubbed false), so the answer changes none of its assertions — but the
        // export has to exist.
        decideBrandLibraryAccess: () => ({ canUse: true, reason: "eligible" }),
      };
    }
    if (specifier === "@/lib/brand-visual-job-acceptance.server") {
      return {
        resolveBrandVisualRenderAccess: ({
          requestsBrandVisualImage,
          hasAdmittedPersistedPin,
          liveAccess,
        }: {
          requestsBrandVisualImage: boolean;
          hasAdmittedPersistedPin: boolean;
          liveAccess: { canUse?: boolean };
        }) => requestsBrandVisualImage && (liveAccess.canUse || hasAdmittedPersistedPin)
          ? liveAccess.canUse
            ? liveAccess
            : { canUse: true, cohort: "existing-pin", bucket: null }
          : null,
        prepareBrandVisualJobAcceptance: async () => {
          touchMutable("brand-visual-job-acceptance");
          return null;
        },
      };
    }
    if (specifier === "@/lib/brand-visual-pin-admission") return brandVisualPinAdmissionModule;
    if (specifier === "@/lib/project-look.server") {
      return {
        projectHasPersistedVisualPin: async () => false,
        projectHasAdmittedPersistedPin: async () => false,
        prepareProjectVisualPin: async () => {
          touchMutable("project-visual-pin");
          return null;
        },
        prepareProjectVisualSnapshotAwaitingPreflight: async () => null,
        prepareUploadProjectVisualSnapshot: async () => null,
        ProjectLookError: class ProjectLookError extends Error {},
        syncTemplateStylePackLookForRender: async () => {
          touchMutable("sync-template-style-pack-look");
          return false;
        },
      };
    }
    if (specifier === "@/lib/content-preflight.server") {
      return { contentPreflightSourceHash: (kind: string, script: string) => `${kind}:${script}` };
    }
    if (specifier === "@/lib/scene-content-policy") return sceneContentPolicyModule;
    if (specifier === "@/lib/brand-profile-library.server") {
      return {
        BrandProfileLibraryError: class BrandProfileLibraryError extends Error {
          constructor(readonly code: string, message: string) {
            super(message);
          }
        },
      };
    }
    if (specifier === "@/lib/first-clip-path.server") {
      return {
        resolveFirstClipPath: async () => ({ onPath: false, reason: "has_completed_video" }),
        ensureFirstClipProjectSpine: async () => ({ profileId: "p", revisionId: "r" }),
      };
    }
    // The accounts of this harness are customers: no new look, so `startedFrom` never counts.
    if (specifier === "@/lib/studio-look.server") return { canSeeNewLook: () => false };
    if (specifier === "@/lib/first-clip-path") return firstClipPathModule;
    // Zero-import leaf (ADR 0063 reserved key namespace) — run the real predicate.
    if (specifier === "@/lib/mcp/chain-key") return mcpChainKeyModule;
    if (specifier === "@/lib/managed-stock.server") {
      // MANAGED_STOCK off is the default posture this harness replays: the route
      // must still answer a keyless caller with `missing_key: broll`.
      return {
        resolveManagedStockAccess: async () => ({
          eligible: false,
          reason: "flag_off",
          pexelsKey: null,
          pixabayKey: null,
        }),
      };
    }
    if (specifier === "@/lib/render-plan-preflight") return renderPlanPreflightModule;
    if (specifier === "@/lib/ai-spend-limits") return aiSpendLimitsModule;
    if (specifier === "@/lib/avatar-duration") return avatarDurationModule;
    if (specifier === "@/lib/quota-error") return quotaErrorModule;
    // Pure module (voice style id/direction helpers, no deps) — run the real
    // normalizer so exact-replay sees production style coercion.
    if (specifier === "@/lib/gemini-voice-styles") return geminiVoiceStylesModule;
    // Exact replays return before mutable external-media validation. Keep the
    // import available, but fail if this scenario unexpectedly reaches it.
    if (specifier === "@/lib/external-media.server") {
      const unexpectedValidation = async () => {
        throw new Error("exact-replay scenario unexpectedly reached external-media validation");
      };
      return {
        validateExternalMediaExport: unexpectedValidation,
        validateExternalWindowEdits: unexpectedValidation,
      };
    }
    // The same for the check of the files behind changed pictures: an exact replay answers first.
    if (specifier === "@/lib/own-broll-files.server") {
      return {
        UNKNOWN_WINDOW_FILE_MESSAGE: "unknown window file",
        windowWithUnknownFile: async () => {
          throw new Error("exact-replay scenario unexpectedly reached the check of picture files");
        },
      };
    }
    // T5: the export / B-roll re-render enqueue moved out of the route. Load the REAL module
    // against this same table, so its source lookup still touches the "source-job" gate.
    if (specifier === "@/lib/editor-export-enqueue") {
      return loadPlainModule(editorExportEnqueueSource, editorExportEnqueuePath, requireMock);
    }
    // PR-A fix round: jobs/route.ts now imports MAX_PENDING_EDIT_REVISION instead of
    // hardcoding its own copy of the bound. pending-edit-draft.ts pulls in prisma/video-job/
    // headline-hook/etc., none of which this scenario exercises, so stub just the constant
    // the route actually uses (kept byte-equal to the real module's value).
    if (specifier === "@/lib/mcp/pending-edit-draft") return { MAX_PENDING_EDIT_REVISION: 2_147_483_646 };
    // EP5 U7: editor-export-enqueue builds the music mix only for an export that carries a
    // backgroundMusic edit. No exact-replay scenario sends one, so a call here is a harness bug.
    if (specifier === "@/lib/background-music.server") {
      return {
        buildBackgroundMusicAudioMix: async () => {
          throw new Error("exact-replay scenario unexpectedly sent backgroundMusic");
        },
      };
    }
    if (specifier === "@/lib/background-music") return backgroundMusicPure;
    if (specifier === "@/lib/tts-pace") return ttsPaceModule;
    if (specifier === "@/lib/presenter-tighten") return presenterTightenModule;
    if (specifier === "@/lib/broll-window-style") return brollWindowStyleModule;
    if (specifier === "@/lib/style-pack-catalog") return stylePackCatalogModule;
    if (specifier === "@/lib/style-pack-snapshot") return stylePackSnapshotModule;
    if (specifier === "@/lib/transition-sfx") return transitionSfxModule;
    if (specifier === "@/lib/motion-broll-catalog") return motionBrollCatalogModule;
    if (specifier === "@/lib/story-director-planner") return storyDirectorPlannerModule;
    if (specifier === "@/lib/editor-style-preset-contract") return editorStylePresetContract;
    if (specifier === "@/lib/mcp/orchestrator-steps") return orchestratorSteps;
    if (specifier === "@/lib/style-community-window-overrides") return styleCommunityWindowOverridesModule;
    throw new Error(`unhandled exact-replay route import: ${specifier}`);
  };
  const factory = new Function("require", "module", "exports", compileJobsRoute(jobsRouteSource));
  factory(requireMock, evaluatedModule, evaluatedModule.exports);
  const POST = evaluatedModule.exports.POST as (request: Request) => Promise<Response>;
  const response = await POST(new Request("https://example.test/api/videos/jobs", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input.body),
  }));
  return {
    response,
    responseBody: await response.json() as Record<string, unknown>,
    replayQueries,
    legacyScanQueries,
    createCalls,
    mutableTouches,
    expectedFingerprint,
  };
}

export async function exactReplayIdentityPrecedesMutableGates(): Promise<void> {
  const canonicalLeft = {
    idempotencyKey: "ignored-left",
    nested: { zebra: 2, alpha: true },
    ordered: [1, "1", false],
  };
  const canonicalRight = {
    ordered: [1, "1", false],
    nested: { alpha: true, zebra: 2 },
    idempotencyKey: "ignored-right",
  };
  assert.equal(
    canonicalVideoJobRequest("preview", canonicalLeft),
    canonicalVideoJobRequest("preview", canonicalRight),
    "canonical identity recursively sorts object keys and excludes the transport key",
  );
  const canonicalFingerprint = await fingerprintVideoJobRequest("preview", canonicalLeft);
  assert.equal(
    canonicalFingerprint,
    runtimeRequestFingerprint("preview", canonicalLeft),
    "the shared helper emits the stable versioned SHA-256 vector",
  );
  assert.notEqual(
    canonicalFingerprint,
    await fingerprintVideoJobRequest("export", canonicalLeft),
    "operation kind is part of the logical identity",
  );
  assert.notEqual(
    canonicalFingerprint,
    await fingerprintVideoJobRequest("preview", { ...canonicalLeft, ordered: ["1", 1, false] }),
    "array order and JSON scalar types remain significant",
  );
  // ── legacy compatibility key (ฟังก์ชันจริง ไม่ stub) ─────────────────────────────────
  const legacyCompatibilityKey = legacyVideoJobIdempotencyKey(canonicalFingerprint);
  assert.equal(
    legacyCompatibilityKey,
    legacyVideoJobIdempotencyKey(canonicalFingerprint),
    "the compatibility key is stable across retries and cannot race at a time boundary",
  );
  const otherFingerprint = await fingerprintVideoJobRequest("preview", {
    ...canonicalLeft,
    ordered: ["1", 1, false],
  });
  assert.notEqual(
    legacyCompatibilityKey,
    legacyVideoJobIdempotencyKey(otherFingerprint),
    "a different logical body can never land on the same compatibility key",
  );
  const secondAttemptKey = legacyVideoJobIdempotencyKey(canonicalFingerprint, 2);
  assert.notEqual(
    secondAttemptKey,
    legacyCompatibilityKey,
    "a later attempt of the same body owns its own durable slot",
  );
  assert.deepEqual([
    legacyVideoJobAttemptNumber(legacyCompatibilityKey, canonicalFingerprint),
    legacyVideoJobAttemptNumber(secondAttemptKey, canonicalFingerprint),
    legacyVideoJobAttemptNumber(legacyVideoJobIdempotencyKey(canonicalFingerprint, 3), canonicalFingerprint),
    legacyVideoJobAttemptNumber("client-chosen-attempt-key", canonicalFingerprint),
    legacyVideoJobAttemptNumber(legacyVideoJobIdempotencyKey(otherFingerprint, 2), canonicalFingerprint),
    legacyVideoJobAttemptNumber(null, canonicalFingerprint),
  ], [1, 2, 3, null, null, null], "attempt numbering round-trips and never claims a foreign key");
  assert.equal(
    [legacyCompatibilityKey, secondAttemptKey]
      .every((key) => key.startsWith(legacyVideoJobKeyPrefix(canonicalFingerprint)) && key.length <= 120),
    true,
    "every server-generated attempt key is prefix-scannable and fits the durable schema limit",
  );

  const clock = Date.UTC(2026, 6, 26, 12, 0, 0);
  for (const status of ["queued", "processing", "waiting_provider"]) {
    assert.equal(
      isLegacyVideoJobReplayable(
        { status, createdAt: new Date(clock - LEGACY_VIDEO_JOB_REPLAY_WINDOW_MS * 5) },
        clock,
      ),
      true,
      `an in-flight ${status} attempt always replays, however long it has been running`,
    );
  }
  for (const status of ["done", "failed", "canceled"]) {
    assert.deepEqual([
      isLegacyVideoJobReplayable({ status, createdAt: new Date(clock - 1_000) }, clock),
      isLegacyVideoJobReplayable(
        { status, createdAt: new Date(clock - LEGACY_VIDEO_JOB_REPLAY_WINDOW_MS) },
        clock,
      ),
      isLegacyVideoJobReplayable(
        { status, createdAt: new Date(clock - LEGACY_VIDEO_JOB_REPLAY_WINDOW_MS - 1) },
        clock,
      ),
      isLegacyVideoJobReplayable({ status, createdAt: null }, clock),
    ], [true, true, false, false], `a ${status} attempt dedupes fast retries but stops pinning the tab`);
  }

  const attemptFingerprint = "a".repeat(64);
  const attemptBaseKey = legacyVideoJobIdempotencyKey(attemptFingerprint);
  const aged = (status: string, key: string): LegacyVideoJobAttemptRow => ({
    idempotencyKey: key,
    status,
    createdAt: new Date(clock - LEGACY_VIDEO_JOB_REPLAY_WINDOW_MS - 60_000),
  });
  assert.deepEqual([
    resolveLegacyVideoJobAttemptKey(attemptFingerprint, [], clock),
    resolveLegacyVideoJobAttemptKey(
      attemptFingerprint,
      [{ idempotencyKey: attemptBaseKey, status: "processing", createdAt: new Date(clock - 60_000) }],
      clock,
    ),
    resolveLegacyVideoJobAttemptKey(attemptFingerprint, [aged("failed", attemptBaseKey)], clock),
    resolveLegacyVideoJobAttemptKey(
      attemptFingerprint,
      [
        aged("failed", attemptBaseKey),
        aged("canceled", legacyVideoJobIdempotencyKey(attemptFingerprint, 2)),
      ],
      clock,
    ),
    resolveLegacyVideoJobAttemptKey(
      attemptFingerprint,
      [
        aged("failed", attemptBaseKey),
        { idempotencyKey: legacyVideoJobIdempotencyKey(attemptFingerprint, 2), status: "queued", createdAt: null },
      ],
      clock,
    ),
    resolveLegacyVideoJobAttemptKey(
      attemptFingerprint,
      [aged("done", "a-client-chosen-key")],
      clock,
    ),
  ], [
    attemptBaseKey,
    attemptBaseKey,
    legacyVideoJobIdempotencyKey(attemptFingerprint, 2),
    legacyVideoJobIdempotencyKey(attemptFingerprint, 3),
    legacyVideoJobIdempotencyKey(attemptFingerprint, 2),
    attemptBaseKey,
  ], "attempt selection reuses a live slot, rotates past terminal history, and ignores foreign keys");

  // ── legacy route behaviour ────────────────────────────────────────────────────────
  const legacyWarning = "หน้าเว็บนี้เป็นเวอร์ชันเก่า งานถูกส่งแล้ว กรุณารีเฟรชหน้าก่อนสั่งงานครั้งถัดไป";
  const legacyBody = {
    script: "request submitted by a tab opened before idempotency deployment",
    voiceProvider: "gemini",
    stockSource: "stock",
    subtitleMode: "sentence",
    subtitlePosition: "bottom",
  };
  const legacyFingerprint = runtimeRequestFingerprint("preview", legacyBody);
  const legacyBaseKey = legacyVideoJobIdempotencyKey(legacyFingerprint);
  const legacyRetryKey = legacyVideoJobIdempotencyKey(legacyFingerprint, 2);
  const legacyCreate = await runExactReplayRouteScenario({ body: legacyBody });
  assert.equal(legacyCreate.response.status, 200, "a stale client without a transport key remains compatible");
  assert.deepEqual(legacyCreate.responseBody, {
    jobId: "new-route-job",
    status: "queued",
    idempotencyKey: legacyBaseKey,
    idempotencyFingerprint: legacyFingerprint,
    warning: legacyWarning,
    legacyClient: true,
    reloadRecommended: true,
  }, "a stale-client create returns the exact compatibility payload");
  assert.equal(legacyCreate.createCalls.length, 1, "a stale client creates one durable job");
  assert.equal(
    legacyCreate.createCalls[0].idempotencyKey,
    legacyBaseKey,
    "the server assigns a deterministic compatibility key",
  );
  assert.equal(
    legacyCreate.createCalls[0].options.idempotencyFingerprint,
    legacyFingerprint,
    "the compatibility request persists the same canonical fingerprint",
  );
  assert.deepEqual(legacyCreate.legacyScanQueries, [{
    userId: "route-user",
    idempotencyKey: { startsWith: legacyVideoJobKeyPrefix(legacyFingerprint) },
  }], "the attempt scan is scoped to the authenticated user and this fingerprint only");

  const missingAutoMixReceipt = await runExactReplayRouteScenario({
    body: {
      script: "public AutoMix must approve a receipt",
      voiceProvider: "gemini",
      stockSource: "auto-mix",
      autoMixWeights: { video: 3, photo: 2, ai: 1 },
    },
  });
  assert.equal(missingAutoMixReceipt.response.status, 400,
    "public AutoMix cannot mint an unlimited AI-image budget by omitting Render Receipt");
  assert.equal(missingAutoMixReceipt.responseBody.error, "render_receipt_required");
  assert.equal(missingAutoMixReceipt.createCalls.length, 0);

  const fractionalAutoMixReceipt = await runExactReplayRouteScenario({
    body: {
      script: "fractional ceiling is not an approved receipt",
      voiceProvider: "gemini",
      stockSource: "auto-mix",
      autoMixWeights: { video: 3, photo: 2, ai: 1 },
      maxAiImages: 1.5,
    },
  });
  assert.equal(fractionalAutoMixReceipt.response.status, 400,
    "a malformed public AutoMix ceiling fails closed instead of being rounded or ignored");
  assert.equal(fractionalAutoMixReceipt.createCalls.length, 0);

  const zeroAutoMixReceipt = await runExactReplayRouteScenario({
    body: {
      script: "zero new images is a valid receipt",
      voiceProvider: "gemini",
      stockSource: "auto-mix",
      autoMixWeights: { video: 3, photo: 2, ai: 1 },
      maxAiImages: 0,
    },
  });
  assert.equal(zeroAutoMixReceipt.response.status, 200,
    "an explicit zero-image receipt remains valid for retained/reduced-density AutoMix");
  assert.equal(zeroAutoMixReceipt.createCalls.length, 1);

  const otherLegacyBody = { ...legacyBody, script: "a different stale request" };
  const otherLegacyCreate = await runExactReplayRouteScenario({ body: otherLegacyBody });
  assert.notEqual(
    otherLegacyCreate.createCalls[0].idempotencyKey,
    legacyCreate.createCalls[0].idempotencyKey,
    "two different stale bodies never collide on one compatibility key",
  );
  assert.equal(
    otherLegacyCreate.createCalls[0].idempotencyKey,
    legacyVideoJobIdempotencyKey(runtimeRequestFingerprint("preview", otherLegacyBody)),
    "each stale body derives its key from its own canonical fingerprint",
  );

  const legacyInflightRow = {
    id: "legacy-existing-job",
    status: "processing",
    idempotencyKey: legacyBaseKey,
    idempotencyFingerprint: legacyFingerprint,
  };
  const legacyReplay = await runExactReplayRouteScenario({
    body: legacyBody,
    persistedRow: legacyInflightRow,
    legacyRows: [{ idempotencyKey: legacyBaseKey, status: "processing", createdAt: new Date() }],
    failOnMutableGate: true,
  });
  assert.equal(legacyReplay.response.status, 200, "a stale-client retry replays the durable job");
  assert.deepEqual(legacyReplay.responseBody, {
    jobId: "legacy-existing-job",
    status: "processing",
    idempotencyKey: legacyBaseKey,
    idempotencyFingerprint: legacyFingerprint,
    idempotentReplay: true,
    legacyClient: true,
    reloadRecommended: true,
    warning: legacyWarning,
  }, "a stale-client replay returns the exact compatibility payload");
  assert.deepEqual(legacyReplay.mutableTouches, [], "a stale-client replay touches no mutable gate");
  assert.equal(legacyReplay.createCalls.length, 0, "a stale-client retry cannot duplicate the job");

  const legacyFastRetry = await runExactReplayRouteScenario({
    body: legacyBody,
    persistedRow: { ...legacyInflightRow, id: "legacy-just-failed-job", status: "failed" },
    legacyRows: [{ idempotencyKey: legacyBaseKey, status: "failed", createdAt: new Date() }],
    failOnMutableGate: true,
  });
  assert.equal(legacyFastRetry.responseBody.jobId, "legacy-just-failed-job", "a double-submit inside the window still dedupes");
  assert.equal(legacyFastRetry.createCalls.length, 0, "a double-submit cannot create a second billable job");

  for (const terminalStatus of ["done", "failed", "canceled"]) {
    const staleTerminal = await runExactReplayRouteScenario({
      body: legacyBody,
      // แถวเดิมยังอยู่: ถ้า route ยังถามคีย์ base มันจะ replay งานที่จบไปแล้วเหมือนเดิม
      persistedRow: {
        id: `legacy-${terminalStatus}-job`,
        status: terminalStatus,
        idempotencyKey: legacyBaseKey,
        idempotencyFingerprint: legacyFingerprint,
      },
      legacyRows: [{
        idempotencyKey: legacyBaseKey,
        status: terminalStatus,
        createdAt: new Date(Date.now() - LEGACY_VIDEO_JOB_REPLAY_WINDOW_MS - 60_000),
      }],
    });
    assert.equal(staleTerminal.response.status, 200, `an aged ${terminalStatus} attempt still answers 200`);
    assert.equal(
      staleTerminal.responseBody.jobId,
      "new-route-job",
      `a stale tab resubmitting after an aged ${terminalStatus} attempt gets a NEW job, not the old one`,
    );
    assert.equal(staleTerminal.responseBody.idempotentReplay, undefined);
    assert.equal(staleTerminal.createCalls.length, 1, `the rotated ${terminalStatus} attempt creates exactly one job`);
    assert.equal(
      staleTerminal.createCalls[0].idempotencyKey,
      legacyRetryKey,
      `the rotated ${terminalStatus} attempt writes a fresh deterministic slot`,
    );
    assert.equal(
      staleTerminal.createCalls[0].options.idempotencyFingerprint,
      legacyFingerprint,
      `the rotated ${terminalStatus} attempt keeps the same canonical fingerprint`,
    );
  }

  const legacyConcurrentTabs = await runExactReplayRouteScenario({
    body: legacyBody,
    legacyRows: [{
      idempotencyKey: legacyBaseKey,
      status: "failed",
      createdAt: new Date(Date.now() - LEGACY_VIDEO_JOB_REPLAY_WINDOW_MS - 60_000),
    }],
    persistedRow: null,
    // แท็บที่ชนะเขียนคีย์ :r2 ไปแล้ว → แท็บนี้โดน unique constraint
    persistedAfterCreate: {
      id: "legacy-race-winner-job",
      status: "queued",
      idempotencyKey: legacyRetryKey,
      idempotencyFingerprint: legacyFingerprint,
    },
    createThrowsP2002: true,
  });
  assert.equal(legacyConcurrentTabs.response.status, 200, "two stale tabs firing at once resolve to one job");
  assert.equal(legacyConcurrentTabs.responseBody.jobId, "legacy-race-winner-job");
  assert.equal(legacyConcurrentTabs.responseBody.idempotentReplay, true);
  assert.equal(legacyConcurrentTabs.createCalls.length, 1, "the losing tab attempts no second durable create");
  assert.equal(
    legacyConcurrentTabs.replayQueries.at(-1)?.idempotencyKey,
    legacyRetryKey,
    "the P2002 re-query reuses the same rotated attempt key",
  );

  const legacyCrossUser = await runExactReplayRouteScenario({
    body: legacyBody,
    persistedRow: legacyInflightRow,
    legacyRows: [{ idempotencyKey: legacyBaseKey, status: "processing", createdAt: new Date() }],
    persistedRowUserId: "different-user",
  });
  assert.equal(legacyCrossUser.responseBody.jobId, "new-route-job", "another user's compatibility row cannot be replayed");
  assert.equal(legacyCrossUser.createCalls.length, 1);
  assert.equal(
    legacyCrossUser.createCalls[0].idempotencyKey,
    legacyBaseKey,
    "a cross-user collision does not rotate this user's first attempt",
  );
  assert.equal(
    [...legacyCrossUser.legacyScanQueries, ...legacyCrossUser.replayQueries]
      .every((where) => where.userId === "route-user"),
    true,
    "every compatibility lookup is scoped to the authenticated user",
  );

  for (const malformedIdempotencyKey of [null, 42, ""]) {
    const malformed = await runExactReplayRouteScenario({
      body: { ...legacyBody, idempotencyKey: malformedIdempotencyKey },
    });
    assert.equal(
      malformed.response.status,
      400,
      "an explicitly malformed transport key fails closed instead of using compatibility mode",
    );
    assert.equal(malformed.createCalls.length, 0);
  }

  const body = {
    idempotencyKey: "exact-preflight-key",
    projectId: "project-before-quota-change",
    script: "same immutable render request",
    voiceProvider: "gemini",
    stockSource: "stock",
    subtitleMode: "sentence",
    subtitlePosition: "bottom",
    billingContext: { requestedScenes: 4, weights: [1, 2, 3] },
  };
  const fingerprint = runtimeRequestFingerprint("preview", body);
  for (const status of ["queued", "processing", "done", "failed", "canceled"]) {
    const result = await runExactReplayRouteScenario({
      body,
      persistedRow: {
        id: `existing-${status}`,
        status,
        idempotencyKey: body.idempotencyKey,
        idempotencyFingerprint: fingerprint,
      },
      failOnMutableGate: true,
    });
    assert.equal(result.response.status, 200, `exact ${status} replay bypasses mutable gates`);
    assert.deepEqual(result.responseBody, {
      jobId: `existing-${status}`,
      status,
      idempotencyKey: body.idempotencyKey,
      idempotencyFingerprint: fingerprint,
      idempotentReplay: true,
    }, `exact ${status} replay returns authenticated ownership evidence`);
    assert.deepEqual(result.mutableTouches, [], `exact ${status} replay touches no mutable gate`);
    assert.equal(result.createCalls.length, 0, `exact ${status} replay creates no job`);
  }

  for (const operationBody of [
    {
      idempotencyKey: "exact-export-preflight-key",
      mode: "export",
      sourceJobId: "source-export-job",
      subtitleOverlayConfig: { captions: [] },
      exportSceneCount: 3,
    },
    {
      idempotencyKey: "exact-broll-preflight-key",
      mode: "broll-rerender",
      sourceJobId: "source-broll-job",
      windowEdits: [{ index: 0, src: "/api/stocks/replacement.mp4" }],
    },
  ]) {
    const operationKind = operationBody.mode as "export" | "broll-rerender";
    const operationFingerprint = runtimeRequestFingerprint(operationKind, operationBody);
    const result = await runExactReplayRouteScenario({
      body: operationBody,
      persistedRow: {
        id: `existing-${operationKind}`,
        status: "done",
        idempotencyKey: operationBody.idempotencyKey,
        idempotencyFingerprint: operationFingerprint,
      },
      failOnMutableGate: true,
    });
    assert.equal(result.response.status, 200, `exact ${operationKind} replay precedes branch-specific gates`);
    assert.deepEqual(result.mutableTouches, [], `exact ${operationKind} replay touches no source/render gate`);
  }

  for (const mismatch of [
    { label: "body", fingerprint: runtimeRequestFingerprint("preview", { ...body, script: "different" }) },
    { label: "project", fingerprint: runtimeRequestFingerprint("preview", { ...body, projectId: "other-project" }) },
    { label: "kind", fingerprint: runtimeRequestFingerprint("export", { ...body, mode: "export" }) },
    { label: "source", fingerprint: runtimeRequestFingerprint("preview", { ...body, sourceJobId: "other-source" }) },
    { label: "render", fingerprint: runtimeRequestFingerprint("preview", { ...body, subtitlePosition: "top" }) },
    { label: "billing", fingerprint: runtimeRequestFingerprint("preview", { ...body, billingContext: { requestedScenes: 99 } }) },
    { label: "legacy-null", fingerprint: null },
  ]) {
    const result = await runExactReplayRouteScenario({
      body,
      persistedRow: {
        id: `mismatch-${mismatch.label}`,
        status: "queued",
        idempotencyKey: body.idempotencyKey,
        idempotencyFingerprint: mismatch.fingerprint,
      },
      failOnMutableGate: true,
    });
    assert.equal(result.response.status, 409, `${mismatch.label} key reuse fails closed`);
    assert.equal(result.createCalls.length, 0, `${mismatch.label} key reuse creates nothing`);
    assert.deepEqual(result.mutableTouches, [], `${mismatch.label} conflict touches no mutable gate`);
  }

  const exactRaceRow: RouteReplayRow = {
    id: "p2002-exact-job",
    status: "processing",
    idempotencyKey: body.idempotencyKey,
    idempotencyFingerprint: fingerprint,
  };
  const exactRace = await runExactReplayRouteScenario({
    body,
    persistedRow: null,
    persistedAfterCreate: exactRaceRow,
    createThrowsP2002: true,
  });
  assert.equal(exactRace.response.status, 200, "exact P2002 race reuses the winner");
  assert.equal(exactRace.responseBody.jobId, exactRaceRow.id);
  assert.equal(exactRace.replayQueries.length, 2, "P2002 path reuses the same preflight comparator");

  const mismatchRace = await runExactReplayRouteScenario({
    body,
    persistedRow: null,
    persistedAfterCreate: { ...exactRaceRow, id: "p2002-mismatch-job", idempotencyFingerprint: "f".repeat(64) },
    createThrowsP2002: true,
  });
  assert.equal(mismatchRace.response.status, 409, "mismatched P2002 race fails closed");

  const crossUserKey = await runExactReplayRouteScenario({
    body: { ...body, idempotencyKey: "cross-user-isolated-key" },
    persistedRow: {
      id: "other-users-job",
      status: "queued",
      idempotencyKey: "cross-user-isolated-key",
      idempotencyFingerprint: runtimeRequestFingerprint("preview", {
        ...body,
        idempotencyKey: "cross-user-isolated-key",
      }),
    },
    persistedRowUserId: "different-user",
  });
  assert.equal(crossUserKey.response.status, 200, "another user's key cannot block this user's create");
  assert.equal(crossUserKey.responseBody.jobId, "new-route-job");
  assert.equal(crossUserKey.createCalls.length, 1);
  assert.ok(
    crossUserKey.replayQueries.every((where) => (
      where.userId === "route-user"
      && where.idempotencyKey === "cross-user-isolated-key"
    )),
    "every replay comparator query is scoped to the authenticated user and exact key",
  );
  assert.equal(
    crossUserKey.createCalls[0].options.idempotencyFingerprint,
    crossUserKey.expectedFingerprint,
    "a new job atomically persists its exact request fingerprint",
  );

  // T8 fix round 1 (L3): `mcp-chain:` keys belong to the server-chained MCP export (ADR 0063).
  // A caller-supplied one is refused before any replay lookup, mutable gate or durable create.
  for (const body of [
    { idempotencyKey: "mcp-chain:preview-job-1", script: "same logical attempt", voiceProvider: "gemini" },
    { idempotencyKey: "mcp-chain:preview-job-1", mode: "export", sourceJobId: "preview-job-1", subtitleOverlayConfig: {} },
  ] as Array<Record<string, unknown>>) {
    const reserved = await runExactReplayRouteScenario({ body, failOnMutableGate: true });
    assert.equal(reserved.response.status, 409, `a reserved mcp-chain: key is refused (${String(body.mode ?? "preview")})`);
    assert.deepEqual(
      reserved.responseBody,
      { error: "idempotency_conflict", message: "idempotencyKey นี้ถูกใช้แล้ว" },
      "the refusal reuses the route's existing idempotency_conflict shape and copy",
    );
    assert.equal(reserved.createCalls.length, 0, "a reserved key never creates a durable job");
    assert.deepEqual(reserved.replayQueries, [], "a reserved key never reaches the replay lookup");
    assert.deepEqual(reserved.mutableTouches, [], "a reserved key is refused before any mutable gate");
  }
}

async function narrationReviewRequiresDeliberateConfirmedSubmit(): Promise<void> {
  for (const creditsLive of [false, true]) {
    let project = makeShellProject("narration-review", () => true);
    project.scriptTargetDurationSec = 30;
    let submissions = 0;
    let resets = 0;
    const pending = deferred<{ ok: boolean }>();
    const { runner, marker } = mountEditorShell({
      getProject: () => project, creditsLive,
      submit: () => { submissions++; return pending.promise; },
      resetJob: () => { resets++; },
      fetch: async () => ({ ok: true, json: async () => ({ projects: [] }) }),
      navigations: [],
      job: { phase: "done", projectId: project.projectId, jobId: "delivered-take", jobType: "create",
        output: { preview: { audioDurationMs: 34370.958, voiceUrl: "/delivered.wav" } } },
    });
    const find = (name: string) => runtimeNodes(runner.current).find((node) => node.type === marker(name));
    assert.equal(submissions, 0, "mounting a failed-duration take never submits");
    const review = find("NarrationDurationReview");
    assert.ok(review);
    (review.props.onRegenerate as () => void)(); runner.flush();
    assert.equal(find("RenderReceiptDialog")?.props.open, true, "manual generation opens disclosure with either credit flag");
    assert.equal(submissions, 0, "opening disclosure never generates");
    (find("RenderReceiptDialog")!.props.onCancel as () => void)(); runner.flush();
    assert.ok(find("PostPhase"), "cancel keeps the delivered preview");
    assert.equal(submissions, 0);
    const originalProject = project;
    project = makeShellProject("another-project", () => true); runner.rerender();
    assert.equal(find("RenderReceiptDialog")?.props.regeneration ?? false, false,
      "unconfirmed regeneration intent cannot cross project boundaries");
    project = originalProject; runner.rerender();
    (find("NarrationDurationReview")!.props.onEdit as () => void)(); runner.flush();
    assert.equal(resets, 1);
    assert.ok(find("Step1Script"), "edit returns to the real script step");
    (find("Step1Script")!.props.onNext as () => void)(); runner.flush();
    await (find("Step2Elements")!.props.onRender as () => Promise<void>)(); runner.flush();
    assert.equal(find("RenderReceiptDialog")?.props.open, true, "Edit -> Render still discloses cost");
    assert.equal(submissions, 0);
    const confirm = find("RenderReceiptDialog")!.props.onConfirm as (minutes: number) => void;
    confirm(1); confirm(1); runner.flush();
    assert.equal(submissions, 1, "same-tick double confirm submits exactly once");
    pending.resolve({ ok: true }); await settleShell(runner);
    assert.equal(find("RenderReceiptDialog")?.props.open ?? false, false);
    project = makeShellProject("another-project", () => true); runner.rerender();
    assert.equal(find("RenderReceiptDialog")?.props.regeneration ?? false, false, "regeneration intent cannot cross project boundaries");
    runner.unmount();
  }
}

async function projectMenuReopenShowsLoadingAfterErrorAndSuccess(): Promise<void> {
  const firstFetch = deferred<{ ok: boolean; json(): Promise<{ projects?: unknown[] }> }>();
  const secondFetch = deferred<{ ok: boolean; json(): Promise<{ projects?: unknown[] }> }>();
  const thirdFetch = deferred<{ ok: boolean; json(): Promise<{ projects?: unknown[] }> }>();
  const queue = [firstFetch, secondFetch, thirdFetch];
  let fetchCalls = 0;

  const project = makeShellProject("menu-reopen-project", () => true);
  const { runner, marker } = mountEditorShell({
    getProject: () => project,
    submit: async () => ({ ok: true }),
    fetch: async (url) => {
      if (url === "/api/editor-projects") {
        const next = queue[fetchCalls++];
        assert.ok(next, `unexpected /api/editor-projects call #${fetchCalls}`);
        return next.promise;
      }
      throw new Error(`unexpected project-menu fetch: ${url}`);
    },
    navigations: [],
  });

  const textOf = (value: unknown): string => {
    if (typeof value === "string" || typeof value === "number") return String(value);
    if (Array.isArray(value)) return value.map(textOf).join("");
    if (value && typeof value === "object" && "props" in value) {
      return textOf((value as RuntimeNode).props.children);
    }
    return "";
  };
  const setOpen = (open: boolean) => {
    const menu = runtimeNodes(runner.current).find((node) => node.type === marker("DropdownMenu"));
    assert.ok(menu, "EditorV2Shell renders the project DropdownMenu");
    (menu.props.onOpenChange as (next: boolean) => void)(open);
    runner.flush();
  };
  const menuContentText = () => {
    const content = runtimeNodes(runner.current).find((node) => node.type === marker("DropdownMenuContent"));
    return content ? textOf(content) : "";
  };
  const hasMenuErrorAlert = () => runtimeNodes(runner.current).some(
    (node) => node.props.role === "alert" && textOf(node).includes("โหลดรายการไม่สำเร็จ"),
  );

  // 1) Initial open shows loading while fetch #1 is pending, then error after failure.
  setOpen(true);
  assert.equal(fetchCalls, 1, "opening the project menu fetches /api/editor-projects");
  assert.ok(menuContentText().includes("กำลังโหลด…"), "initial open shows loading indicator");
  assert.equal(hasMenuErrorAlert(), false, "no error alert while initial fetch is pending");

  firstFetch.resolve({ ok: false, json: async () => ({}) });
  await settleShell(runner);
  assert.equal(menuContentText().includes("กำลังโหลด…"), false, "loading ends after failed fetch");
  assert.equal(hasMenuErrorAlert(), true, "failed fetch shows project menu error alert");

  // 2) Reopening after a failed load MUST show loading again, never the stale error.
  setOpen(false);
  setOpen(true);
  assert.equal(fetchCalls, 2, "reopening after failure triggers a fresh fetch");
  assert.ok(
    menuContentText().includes("กำลังโหลด…"),
    "reopening after a failed load must show กำลังโหลด… until the new response arrives",
  );
  assert.equal(
    hasMenuErrorAlert(),
    false,
    "reopening after a failed load must not show the stale error before the new fetch settles",
  );

  secondFetch.resolve({
    ok: true,
    json: async () => ({ projects: [{ id: "p-1", title: "Clip One", status: "draft" }] }),
  });
  await settleShell(runner);
  assert.equal(menuContentText().includes("กำลังโหลด…"), false, "loading ends after successful fetch");
  assert.ok(menuContentText().includes("Clip One"), "successful fetch renders returned project");

  // 3) Reopening after a good load MUST also show loading until the new answer arrives.
  setOpen(false);
  setOpen(true);
  assert.equal(fetchCalls, 3, "reopening after success triggers a fresh fetch");
  assert.ok(
    menuContentText().includes("กำลังโหลด…"),
    "reopening after a successful load must show กำลังโหลด… until the new response arrives",
  );

  thirdFetch.resolve({
    ok: true,
    json: async () => ({ projects: [{ id: "p-2", title: "Clip Two", status: "draft" }] }),
  });
  await settleShell(runner);
  assert.equal(menuContentText().includes("กำลังโหลด…"), false, "loading ends after second successful fetch");
  assert.ok(menuContentText().includes("Clip Two"), "refreshed project list replaces previous items");

  runner.unmount();
}

export async function verifyProjectJobRuntimeGate(): Promise<void> {
  for (const avatarId of ["", "  "]) {
    const project = { ...makeJobRuntimeProject("create"), activeJobId: null, useAvatar: true, avatarId };
    let sent = false;
    const runner = mountAttemptJobHook(jobSource, project, async () => { sent = true; });
    const submit = runner.current.submit as () => Promise<{ ok: boolean; message?: string }>;
    const result = await submit();
    runner.unmount();
    assert.equal(result.ok, false);
    assert.match(result.message ?? "", /เลือกอวตาร/);
    assert.equal(sent, false, "an enabled avatar cannot silently become a faceless job");
  }
  await narrationReviewRequiresDeliberateConfirmedSubmit();
  await queuedPollSurfacesPosition(jobSource);
  await finishedJobSaysWhichClip(jobSource);
  await failedExportReturnsToLatestAdoptedBrollPreview(jobSource);
  await sameTickConflictBlocksSubmitAndExport(jobSource);
  await archiveCompletionOwnsDeterministicTransition();
  await archiveUnmountInvalidatesLateCompletion();
  await projectMenuReopenShowsLoadingAfterErrorAndSuccess();
  await recoveryCannotReleaseShellReceiptAttempt();
  await recoveryCannotDuplicateOwnedBillableSubmit(jobSource);
  await unrelatedResumeAndProjectReplacementCannotReleaseAttempt(jobSource, "create");
  await unrelatedResumeAndProjectReplacementCannotReleaseAttempt(jobSource, "export");
  await mutableLimitCannotReleaseAttempt(jobSource, "create");
  await mutableLimitCannotReleaseAttempt(jobSource, "export");
  await matchingPollReleasesAttempt(jobSource, "create");
  await matchingPollReleasesAttempt(jobSource, "export");
  await exactReplayIdentityPrecedesMutableGates();
}

export async function verifyProjectJobGateMutationSensitivity(): Promise<void> {
  const dropsQueuePosition = jobSource.replace(
    "queuePosition: d.queuePosition ?? null",
    "queuePosition: null",
  );
  assert.notEqual(dropsQueuePosition, jobSource, "queue-position mutant applied");
  await assert.rejects(
    () => queuedPollSurfacesPosition(dropsQueuePosition),
    /a queued API response surfaces its 1-based queue position/,
    "runtime harness rejects a job state that drops the server queue position",
  );

  const saysNoClip = jobSource.replace(
    ", { detail: { jobId: d.id, projectId: d.projectId, type: d.type } })",
    ")",
  );
  assert.notEqual(saysNoClip, jobSource, "finished-event mutant applied");
  await assert.rejects(
    () => finishedJobSaysWhichClip(saysNoClip),
    /says which clip it is/,
    "runtime harness rejects a finished event that does not name its clip",
  );

  const missingGuards = jobSource.replaceAll(
    "    if (!p.canRunProjectOperation()) return { ok: false, message: PROJECT_OPERATION_BLOCKED_MESSAGE };\n",
    "",
  );
  assert.notEqual(missingGuards, jobSource, "job operation-gate mutant applied");
  await assert.rejects(
    () => sameTickConflictBlocksSubmitAndExport(missingGuards),
    /submit and export consult synchronous project lifecycle ownership/,
    "runtime harness rejects job submission without the synchronous lifecycle getter",
  );

  const releasesAmbiguousAttempt = jobSource.replaceAll(
    `          if (retryAmbiguous) attempt.promise = null;
          else submitAttemptRef.current = null;`,
    `          submitAttemptRef.current = null;`,
  );
  assert.notEqual(releasesAmbiguousAttempt, jobSource, "ambiguous-attempt release mutant applied");
  await assert.rejects(
    () => recoveryCannotDuplicateOwnedBillableSubmit(releasesAmbiguousAttempt),
    "runtime harness rejects a new idempotency key after a committed response is lost",
  );

}
