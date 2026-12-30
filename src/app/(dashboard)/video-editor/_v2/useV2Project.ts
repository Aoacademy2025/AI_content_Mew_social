"use client";

import { scriptTargetDuration } from "@/lib/narration-target";
import { useCallback, useEffect, useRef, useState, type Dispatch, type MutableRefObject, type SetStateAction } from "react";
import { fetchMe, resolveBrandLibraryClientAccess, resolveBrandVisualClientAccess, type MeData } from "@/lib/use-me";
import { DEFAULT_AUTO_MIX_PROVIDERS, type AutoMixImageProvider, type KieImageModel } from "../_components/types";
import { PRESET_PROVIDERS, presetBrollSource, type MixPreset } from "./mix-presets";
import { parseCreateTile, type CreateTile } from "./create-job-body";
import { EDITOR_DEFAULT_DRAFT } from "@/lib/editor-default-draft";
import { DEFAULT_GEMINI_VOICE, resolveGeminiVoiceId } from "@/lib/gemini-voices";
import { resolveGeminiVoiceStyle } from "@/lib/gemini-voice-styles";
import { isActiveStylePackId, type ActiveStylePackId, type MusicMood } from "@/lib/style-pack-catalog";
import { isBrollTransition, type BrollTransition } from "@/lib/broll-window-style";
import { isMotionMascotId, isMotionThemeId, type MotionMascotId, type MotionThemeId } from "@/lib/motion-broll-catalog";
import { isSfxMode, type SfxMode } from "@/lib/transition-sfx";
import {
  isStoryVoiceMode,
  type StoryDirectorModelTier,
  type StoryMomentCaption,
  type StoryVoiceMode,
} from "@/lib/story-director-planner";
import { resolveStep1TemplateDefaults } from "@/lib/video-template-apply";
import { pickDefaultMusicTrack, decideMusicMoodHintCarry, type MusicTrackForMoodPick } from "@/lib/music-mood";
import type { BrollRegionPreference, BrollVisualStyle } from "@/lib/broll-preferences";
import type { ProjectStylePack } from "./project-style-pack";
import type { ProjectMediaState } from "@/lib/media-retention";
import { editorProjectSaveQueue } from "@/lib/editor-project-save-queue";
import { watchForFinishedClip } from "@/lib/opened-clips";
import { resolveLogoEntitlement, type LogoEntitlementState } from "@/lib/logo-entitlement";
import {
  createEditorProjectAutosaveCandidate,
  createEditorProjectAutosaveSnapshot,
  decideEditorProjectAutosaveObservation,
  type EditorProjectAutosaveCandidate,
  type EditorProjectAutosaveSnapshot,
} from "@/lib/editor-project-autosave-lineage";
import {
  decideEditorProjectBootstrap,
  isEditorProjectRecoveryDraft,
} from "@/lib/editor-project-bootstrap";
import {
  clearEditorProjectRecoveryJournal,
  parseEditorProjectRecoveryJournal,
  readEditorProjectRecoveryJournal,
  writeEditorProjectRecoveryJournal,
  type EditorProjectRecoveryJournalV1,
} from "@/lib/editor-project-recovery-journal";
import {
  canonicalizeDraftLogoOverlay,
  logoOverlayForNewProject,
  normalizeLogoOverlayConfig,
  type LogoOverlayConfig,
} from "@/lib/logo-overlay";
import {
  normalizeEditorLayerVisibility,
  type EditorLayerVisibility,
} from "@/lib/editor-layer-visibility";
import {
  parseTtsProvider,
  visibleTtsProvider,
  type OmniVoiceInfo,
  type TtsProvider,
} from "@/lib/tts-providers";
import { useOmniVoiceAvailability } from "../_hooks/useOmniVoiceAvailability";
import {
  saveVideoAccountDefaults,
  type VideoAccountDefaultsPatch,
} from "@/lib/video-account-defaults";
import { fetchClientJson } from "@/lib/client-request-cache";
import { authenticatedFetch } from "@/lib/authenticated-fetch";
import {
  normalizeSubtitleStylePresetConfig,
  type SubtitleStylePresetConfig,
} from "@/lib/editor-style-preset-contract";
import {
  headlineHookDraftFragment,
  savedHeadlineHook,
  type HeadlineHookConfig,
} from "@/lib/headline-hook";
import type { HeyGenAvatarEngine } from "@/lib/heygen-avatar-engine";
import {
  backgroundMusicTrackFilename, isVoiceVolume,
  normalizeBackgroundMusicEdit,
  type BackgroundMusicEdit,
} from "@/lib/background-music";
import {
  parseAppliedStyleSnapshot,
  templateSwitchLeavesAppliedStyle,
  type AppliedStyleSnapshot,
} from "@/lib/style-community-contract";
import {
  normalizeStyleCommunityWindowOverrides,
  type StyleCommunityWindowOverrideMap,
} from "@/lib/style-community-window-overrides";

const DRAFT_KEY = "editor-v2-project";
const PROJECT_ID_KEY = "editor-v2-project-id";
const PROJECT_ACCOUNT_KEY = "editor-v2-project-account";
/** HERO-16: backoff for a failed `/api/user/me`. Bounded on purpose — the point
 *  is to survive one dropped request, not to hammer a database under load. */
const ME_RETRY_DELAYS_MS = [1_500, 5_000, 15_000];
/** Maximum time the shell waits for `GET /api/videos/<id>` when resolving `?resume=`. */
const RESUME_VIDEO_TIMEOUT_MS = 8_000;

export type VideoProjectLookup =
  | { status: "found"; projectId: string }
  | { status: "not_found" }
  | { status: "error" };

/** Resolves a `?resume=<videoId>` address to its owner's project id. Shared by `EditorEntry` and `useV2Project`. */
export async function readVideoProject(
  videoId: string,
  signal: AbortSignal,
  timeoutMs?: number,
): Promise<VideoProjectLookup> {
  const attempt = new AbortController();
  const abortAttempt = () => attempt.abort();
  if (signal.aborted) attempt.abort();
  else signal.addEventListener("abort", abortAttempt, { once: true });
  const timer = timeoutMs && timeoutMs > 0 ? setTimeout(abortAttempt, timeoutMs) : undefined;
  try {
    const response = await authenticatedFetch(
      `/api/videos/${encodeURIComponent(videoId)}`,
      { cache: "no-store", signal: attempt.signal },
    );
    if (response.status === 404) return { status: "not_found" };
    if (!response.ok) return { status: "error" };
    const video = await response.json().catch(() => null) as { projectId?: unknown } | null;
    if (!video || typeof video !== "object") return { status: "error" };
    const projectId = typeof video.projectId === "string" ? video.projectId.trim() : "";
    return projectId ? { status: "found", projectId } : { status: "not_found" };
  } catch {
    return { status: "error" };
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    signal.removeEventListener("abort", abortAttempt);
  }
}

function replaceResumeWithProjectId(projectId: string): void {
  try {
    if (typeof window === "undefined" || !window.history?.replaceState || !window.location?.href) return;
    const url = new URL(window.location.href);
    if (!url.searchParams.has("resume") || url.searchParams.has("projectId")) return;
    url.searchParams.delete("resume");
    url.searchParams.set("projectId", projectId);
    const query = url.searchParams.toString();
    // Not with the state of the entry: Next would take that for its own change and keep the old address in mind.
    window.history.replaceState({}, "", `${url.pathname}${query ? `?${query}` : ""}${url.hash}`);
  } catch {}
}

function scopedProjectIdKey(accountId: string | null): string {
  return accountId ? `${PROJECT_ID_KEY}:${accountId}` : PROJECT_ID_KEY;
}

interface V2Draft {
  scriptTargetDurationSec?: number | null;
  projectTitle?: string; narrativeSourceKind?: V2NarrativeSourceKind;
  mode?: V2Mode; script?: string; clipUrl?: string; clipDurationSec?: number; brollSource?: V2BrollSource;
  voiceEngine?: V2VoiceEngine; geminiVoiceName?: string; geminiVoiceStyle?: string; voiceId?: string; omniVoiceId?: string;
  musicTrack?: string | null; musicTrackKind?: "system" | "user"; bgmVolume?: number; useAvatar?: boolean; avatarId?: string; avatarEngine?: HeyGenAvatarEngine;
  /** Project-level default a pinned Brand Revision's Style Pack may carry (ADR 0058) —
   *  consumed once in applyDraft() to pick a default system track; never itself persisted
   *  back out by buildDraft(). */
  musicMoodDefault?: MusicMood | null;
  targetClipCount?: number; avatarMode?: V2AvatarMode; avatarIntroSecs?: number; avatarTailSecs?: number;
  kieModel?: string; autoMixProviders?: AutoMixImageProvider[]; mixPreset?: MixPreset;
  brollRegionPreference?: BrollRegionPreference; brollVisualStyle?: BrollVisualStyle;
  logoOverlay?: LogoOverlayConfig;
  brandSubtitleDefault?: SubtitleStylePresetConfig;
  layerVisibility?: EditorLayerVisibility;
  headlineHook?: HeadlineHookConfig;
  /** EP5 U7: music changed in the Post phase (or by the MCP agent's export). Absent = the
   *  rendered video's own music. Shared key with the MCP Pending Edit Draft seed. */
  backgroundMusic?: BackgroundMusicEdit;
  voiceVolume?: number;
  /** EP5 Wave 1 (#17, #1, #4): optional TTS speaking speed (0.85..1.25, absent = 1.0),
   *  upload presenter silence-tightening preset, and presenter auto punch-in zoom. */
  ttsSpeed?: number;
  tighten?: boolean;
  punchZoom?: boolean;
  /** EP5 #18 + Landscape Presenter: multi-clip stitch list, display filenames, and 9:16 frame fit ("crop" | "contain"). */
  clipUrls?: string[];
  clipNames?: string[];
  presenterFit?: "crop" | "contain";
  /** HERO-94: active Styled Video Template (`StylePack` V2) selected in Step 1 or Post-Render. */
  templateId?: ActiveStylePackId;
  sfxMode?: SfxMode;
  brollTransition?: BrollTransition;
  /** Brand Kit / Step 2 Motion B-Roll defaults (0 credits, rendered live in Remotion). */
  motionThemeId?: MotionThemeId | null;
  motionMascot?: MotionMascotId | null;
  /** Wave 2 Style Community: modular per-window motion_broll overrides queued before render. */
  styleCommunityWindowOverrides?: StyleCommunityWindowOverrideMap;
  /** Story Director Step 1 pre-planned footage, overlays, brief, voice/model toggles, and Dual TikTok export toggle. */
  storyDirectorBrief?: string;
  storyBgVideos?: unknown[];
  storyOverlays?: unknown[];
  storyVoiceMode?: StoryVoiceMode;
  storyModelTier?: StoryDirectorModelTier;
  storyMomentCaptions?: StoryMomentCaption[];
  dualTikTokExport?: boolean;
  /** HERO-137: opt-in client-only toggle for First-Clip / Express create to auto-trigger
   *  Post-Phase export once the preview job finishes (never sets server `mcpChainExport`). */
  autoExportAfterPreview?: boolean;
  /** T9 (ADR 0063): set once by an MCP `create_video_job` at project creation
   *  (`src/lib/mcp/chain-export.ts`, `MCP_PROJECT_CREATED_VIA`). Read-only pass-through —
   *  no setter exists here, so it never becomes a user edit. Only the literal "mcp" is
   *  ever accepted; any other value is dropped so an untrusted local/legacy draft can
   *  never forge the Agent-created Project label. */
  createdVia?: "mcp";
  /** ADR 0072: set once by the Create page, says which tile this project was made with. Never a
   *  user edit here, only carried along. Unknown values are dropped. */
  createTile?: CreateTile;
}

type ProjectStatus = "draft" | "rendering" | "post" | "exporting" | "exported" | "archived";

export type RecoveryCandidate = {
  draft: Record<string, unknown>;
  revision: number | null;
  updatedAt: string | null;
  trusted: boolean;
};

export type EditorProjectRecoveryState =
  | { status: "none" }
  | { status: "loading" }
  | { status: "load-error"; message: string; notFound?: true }
  | {
      status: "conflict";
      local: RecoveryCandidate;
      server: RecoveryCandidate;
      resolving: false | "local" | "server" | "refresh";
      requiresServerRefresh: boolean;
      error: string | null;
    };

type AutosaveLineageTracker = {
  projectId: string;
  confirmed: EditorProjectAutosaveCandidate;
  issued: Map<number, EditorProjectAutosaveSnapshot>;
  latestLocal: EditorProjectAutosaveCandidate | null;
  blocked: boolean;
  generation: number;
};

function pruneIssuedAutosaveSnapshotsThrough(
  tracker: AutosaveLineageTracker,
  confirmedRevision: number,
): void {
  for (const revision of tracker.issued.keys()) {
    if (revision <= confirmedRevision) tracker.issued.delete(revision);
  }
}

type EditorProjectDraftAttemptResult =
  | {
      kind: "saved";
      candidate: EditorProjectAutosaveCandidate;
      project: Record<string, unknown>;
    }
  | {
      kind: "conflict";
      server: EditorProjectAutosaveCandidate;
    }
  | { kind: "ambiguous" }
  | { kind: "error" };

type SetState<T> = Dispatch<SetStateAction<T>>;

function withUserDraftField<T>(
  draft: V2Draft,
  field: keyof V2Draft,
  value: T,
): V2Draft {
  if (value !== undefined) return { ...draft, [field]: value };
  const next = { ...draft };
  delete next[field];
  return next;
}

function rebasePendingUserDraft(
  base: V2Draft,
  pending: V2Draft,
  authoritative: V2Draft,
): V2Draft {
  const rebased = { ...authoritative } as Record<string, unknown>;
  const baseRecord = base as Record<string, unknown>;
  const pendingRecord = pending as Record<string, unknown>;
  const keys = new Set([...Object.keys(baseRecord), ...Object.keys(pendingRecord)]);
  for (const key of keys) {
    const baseHasKey = Object.hasOwn(baseRecord, key);
    const pendingHasKey = Object.hasOwn(pendingRecord, key);
    const changedByUser = baseHasKey !== pendingHasKey
      || JSON.stringify(baseRecord[key]) !== JSON.stringify(pendingRecord[key]);
    if (!changedByUser) continue;
    if (pendingHasKey) rebased[key] = pendingRecord[key];
    else delete rebased[key];
  }
  return rebased as V2Draft;
}

function useUserDraftState<T>(
  initial: T,
  field: keyof V2Draft,
  effectiveDraftRef: MutableRefObject<V2Draft>,
  canAcceptUserMutation: () => boolean,
  markUserMutation: () => void,
): [T, SetState<T>, SetState<T>] {
  const [value, setRaw] = useState(initial);
  const valueRef = useRef(value);
  const initializedFieldRef = useRef(false);
  if (!initializedFieldRef.current) {
    initializedFieldRef.current = true;
    effectiveDraftRef.current = withUserDraftField(effectiveDraftRef.current, field, value);
  }
  const setSynchronized = useCallback<SetState<T>>((next) => {
    const resolved = typeof next === "function"
      ? (next as (current: T) => T)(valueRef.current)
      : next;
    valueRef.current = resolved;
    effectiveDraftRef.current = withUserDraftField(effectiveDraftRef.current, field, resolved);
    setRaw(resolved);
  }, [effectiveDraftRef, field]);
  const setFromUser = useCallback<SetState<T>>((next) => {
    if (!canAcceptUserMutation()) return;
    setSynchronized(next);
    markUserMutation();
  }, [canAcceptUserMutation, markUserMutation, setSynchronized]);
  return [value, setFromUser, setSynchronized];
}

function freezeRecoveryValue<T>(value: T): T {
  if (!value || typeof value !== "object" || Object.isFrozen(value)) return value;
  for (const child of Object.values(value)) freezeRecoveryValue(child);
  return Object.freeze(value);
}

export function createRecoveryCandidate(input: {
  projectId: string;
  draft: unknown;
  revision: number | null;
  updatedAt: string | null;
  trusted: boolean;
}): RecoveryCandidate | null {
  if (
    input.revision !== null
    && (!Number.isSafeInteger(input.revision) || input.revision < 0)
  ) return null;
  const materialized = parseEditorProjectRecoveryJournal({
    version: 1,
    projectId: input.projectId,
    baseRevision: input.revision ?? 0,
    editedAt: "1970-01-01T00:00:00.000Z",
    draft: input.draft,
  }, input.projectId);
  if (!materialized) return null;
  const draft = canonicalizeDraftLogoOverlay(materialized.draft);
  return freezeRecoveryValue({
    draft,
    revision: input.revision,
    updatedAt: typeof input.updatedAt === "string" ? input.updatedAt : null,
    trusted: input.trusted,
  });
}

export function buildLocalConflictPatchBody(
  conflict: { local: RecoveryCandidate; server: RecoveryCandidate },
  revision: number,
): Record<string, unknown> {
  if (conflict.server.revision === null) throw new Error("server revision is required");
  return {
    draft: conflict.local.draft,
    draftRevision: revision,
    expectedDraftRevision: conflict.server.revision,
    touchLastOpened: true,
  };
}

export function isLatestSavedProjectRevision(
  event: { projectId: string; revision: number; status: string },
  latest: { projectId: string | null; revision: number | null },
): boolean {
  return event.status === "saved"
    && event.projectId === latest.projectId
    && event.revision === latest.revision;
}

function browserStorage() {
  try {
    if (typeof window === "undefined") return null;
    const storage = window.localStorage;
    return storage && typeof storage.getItem === "function" ? storage : null;
  } catch {
    return null;
  }
}

function loadDraft(): V2Draft | null {
  try {
    const storage = browserStorage();
    const raw = storage?.getItem(DRAFT_KEY);
    if (!raw) return null;
    const value: unknown = JSON.parse(raw);
    return isEditorProjectRecoveryDraft(value) ? value as V2Draft : null;
  } catch { return null; }
}

async function loadAccountLogoDefault(): Promise<LogoOverlayConfig | null> {
  const res = await authenticatedFetch("/api/user/brand-assets", { cache: "no-store" });
  if (!res.ok) throw new Error("account defaults unavailable");
  const data = await res.json();
  return normalizeLogoOverlayConfig(data?.defaultLogo?.config);
}

type AccountVideoDefaults = {
  voiceEngine: V2VoiceEngine;
  geminiVoiceName: string;
  voiceId: string;
  avatarId: string;
};

async function loadAccountVideoDefaults(): Promise<AccountVideoDefaults> {
  const res = await authenticatedFetch("/api/user/video-settings", { cache: "no-store" });
  if (!res.ok) throw new Error("account video defaults unavailable");
  const data = await res.json();
  return {
    voiceEngine: visibleTtsProvider(data?.ttsProvider),
    geminiVoiceName: resolveGeminiVoiceId(data?.geminiVoiceName),
    voiceId: typeof data?.elevenlabsVoiceId === "string" ? data.elevenlabsVoiceId.trim() : "",
    avatarId: typeof data?.heygenAvatarId === "string" ? data.heygenAvatarId.trim() : "",
  };
}

/**
 * The draft of a project as the server gives it. One without a name of its own (an AI agent's) has that of the project:
 * else "New Project" stands on the page, and the next save writes it over the real one.
 */
function draftOfProject({ draft, title }: Record<string, unknown>): unknown {
  const known = draft ?? {};
  if (typeof title !== "string" || typeof known !== "object" || Array.isArray(known)) return known;
  return typeof (known as V2Draft).projectTitle === "string" ? known : { ...known, projectTitle: title };
}

function hasProvenJournalBaseJob(
  journal: EditorProjectRecoveryJournalV1 | null,
  project: Record<string, unknown>,
): boolean {
  const baseJobId = journal?.baseJobId;
  if (!baseJobId) return false;
  if (baseJobId === project.activeJobId) return true;
  return Array.isArray(project.activeJobAncestors)
    && project.activeJobAncestors.includes(baseJobId);
}

function isJournalAlreadySavedOnServer(input: {
  journal: EditorProjectRecoveryJournalV1 | null;
  project: Record<string, unknown>;
  projectId: string;
  confirmed: EditorProjectAutosaveCandidate;
}): boolean {
  const { journal, project, projectId, confirmed } = input;
  return !!journal
    && hasProvenJournalBaseJob(journal, project)
    && journal.draft.brollSource !== "external"
    && typeof project.title === "string"
    && journal.draft.projectTitle === project.title
    && [journal.draft, project.draft].every((draft) => createEditorProjectAutosaveCandidate({
      projectId, revision: confirmed.revision, draft,
    })?.fingerprint === confirmed.fingerprint);
}

function autosaveCandidateFromProject(
  projectId: string,
  project: Record<string, unknown>,
): EditorProjectAutosaveCandidate | null {
  if (project.id !== projectId) return null;
  const revision = typeof project.draftRevision === "number" ? project.draftRevision : null;
  if (revision === null) return null;
  const recoveryCandidate = createRecoveryCandidate({
    projectId,
    draft: draftOfProject(project),
    revision,
    updatedAt: typeof project.updatedAt === "string" ? project.updatedAt : null,
    trusted: true,
  });
  if (!recoveryCandidate) return null;
  return createEditorProjectAutosaveCandidate({
    projectId,
    revision,
    draft: recoveryCandidate.draft,
  });
}

async function saveEditorProjectDraft(
  snapshot: EditorProjectAutosaveSnapshot,
  signal: AbortSignal,
): Promise<EditorProjectDraftAttemptResult> {
  try {
    const res = await authenticatedFetch(`/api/editor-projects/${encodeURIComponent(snapshot.projectId)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: (snapshot.draft as V2Draft).projectTitle,
        draft: snapshot.draft,
        draftRevision: snapshot.revision,
        expectedDraftRevision: snapshot.expectedDraftRevision,
        touchLastOpened: true,
      }),
      signal,
    });
    if (signal.aborted) return { kind: "ambiguous" };
    const payload = await res.json().catch(() => null);
    if (signal.aborted) return { kind: "ambiguous" };
    const project = payload?.project as Record<string, unknown> | null | undefined;
    const candidate = project
      ? autosaveCandidateFromProject(snapshot.projectId, project)
      : null;
    if (res.status === 409) {
      return candidate
        ? { kind: "conflict", server: candidate }
        : { kind: "ambiguous" };
    }
    if (!res.ok) return { kind: "error" };
    if (
      !candidate
      || candidate.revision !== snapshot.revision
      || candidate.fingerprint !== snapshot.fingerprint
    ) return { kind: "ambiguous" };
    return { kind: "saved", candidate, project: project! };
  } catch {
    return { kind: "ambiguous" };
  }
}

async function loadAuthoritativeEditorProjectDraft(
  projectId: string,
  signal: AbortSignal,
): Promise<{
  candidate: EditorProjectAutosaveCandidate;
  project: Record<string, unknown>;
} | null> {
  try {
    const response = await authenticatedFetch(`/api/editor-projects/${encodeURIComponent(projectId)}`, {
      cache: "no-store",
      signal,
    });
    if (!response.ok || signal.aborted) return null;
    const payload = await response.json().catch(() => null);
    if (signal.aborted) return null;
    const project = payload?.project as Record<string, unknown> | null | undefined;
    const candidate = project ? autosaveCandidateFromProject(projectId, project) : null;
    return candidate && project ? { candidate, project } : null;
  } catch {
    return null;
  }
}

/**
 * Editor v2 project state (เฟสตั้งค่า สเต็ป 1–2) — ตาม state model ในแผน:
 * project: { script, mode, brollSource, voiceEngine, voiceId, musicTrack, avatarId|null }
 *
 * P3 = state + read-only wiring (โหลดค่า default จริงจาก /api/user/video-settings,
 * โควตาจาก /api/videos/usage, ข้อมูลอวตารจาก /api/heygen/avatar-info).
 * การเรนเดอร์จริง + persist draft มาใน P4 (VideoJob preview mode).
 */

export type V2Mode = "script" | "upload";
export type V2NarrativeSourceKind = "ai-script" | "creator-script" | "upload-transcript";
// HERO-42: the union and its API mapping live together in ./broll-source so a
// new member cannot reach the backend unmapped.
export type { V2BrollSource } from "./broll-source";
import type { V2BrollSource } from "./broll-source";
export type V2VoiceEngine = TtsProvider;
export type V2AvatarMode = "bookend" | "bookend-both" | "full";

export type ProjectInitializationState =
  | "loading-defaults"
  | "creating-project"
  | "empty"
  | "ready"
  | "error";

export interface V2Usage {
  plan?: string;
  minutes?: { used: number; limit: number; remaining: number };
}

export interface V2AvatarInfo {
  name?: string;
  previewUrl?: string;
}

export interface V2ElevenVoice {
  voice_id: string;
  name: string;
  category?: string;
}

export type V2OmniVoice = OmniVoiceInfo;

/** The new-project defaults. Lives in @/lib/editor-default-draft so the Hero
 *  Script "ส่งไปตัดต่อ" handoff (which creates EditorProjects on the server)
 *  seeds the exact same draft this hook does — same object, no second copy. */
const DEFAULT_PROJECT = EDITOR_DEFAULT_DRAFT;

/** `projectId`: the project of this page, for a page that knows it. It counts like the id in the
 *  address: another project is never opened in its place. Read when the page mounts, so another
 *  id needs another mount.
 *  `saveAgainMs`: a save nobody answered (no net) is no question for the person. Work goes on, and it is
 *  sent again by itself after these waits. Only another version that was really seen is a conflict. */
export function useV2Project({ projectId: givenProjectId, saveAgainMs }: { projectId?: string; saveAgainMs?: readonly number[] } = {}) {
  const keepsTrying = saveAgainMs !== undefined;
  const [accountId, setAccountId] = useState<string | null>(null);
  // Keep the first client render byte-compatible with SSR. Local/server drafts are
  // applied after mount in ensureServerProject(); reading localStorage here causes
  // hydration text mismatches when a previous draft exists.
  const draftRef = useRef<V2Draft>({});
  const effectiveDraftRef = useRef<V2Draft>({});
  const d = draftRef.current;
  const accountDraftDefaultsAllowedRef = useRef(true);
  const hasHydratedDraftRef = useRef(false);
  const trustedResumeDraftRef = useRef<V2Draft | null>(null);
  const trustedResumeJournalRef = useRef<EditorProjectRecoveryJournalV1 | null>(null);
  const projectIdStorageKeyRef = useRef(PROJECT_ID_KEY);
  const bootstrapGenerationRef = useRef(0);
  const bootstrapAbortControllerRef = useRef<AbortController | null>(null);
  const userDraftMutationTokenRef = useRef(0);
  const stagedUserDraftMutationTokenRef = useRef(0);
  const stageExplicitUserDraftMutationRef = useRef<() => void>(() => {});
  const markUserDraftMutation = useCallback(() => {
    accountDraftDefaultsAllowedRef.current = false;
    trustedResumeDraftRef.current = null;
    trustedResumeJournalRef.current = null;
    userDraftMutationTokenRef.current += 1;
    stageExplicitUserDraftMutationRef.current();
  }, []);
  const [projectId, setProjectId] = useState<string | null>(null);
  const [brandContentPreflightId, setBrandContentPreflightId] = useState<string | null>(null);
  const [hasPersistedVisualPin, setHasPersistedVisualPinRaw] = useState(false);
  const setHasPersistedVisualPin = useCallback((next: boolean) => {
    setHasPersistedVisualPinRaw((prev) => prev === next ? prev : next);
  }, []);
  // ADR 0059 amendment + wave 1b (D1): a pin alone no longer says anything
  // about AI images — every plan can own one. This mirrors the render-time
  // predicate (`hasAdmittedPersistedPin`) exactly, so the Editor never offers
  // an AI-image action the render would refuse. NOT implied by (and does not
  // imply) `hasPersistedVisualPin` — see the comment on the server response
  // shape in `editor-projects.ts`.
  const [hasAdmittedVisualPin, setHasAdmittedVisualPinRaw] = useState(false);
  const setHasAdmittedVisualPin = useCallback((next: boolean) => {
    setHasAdmittedVisualPinRaw((prev) => prev === next ? prev : next);
  }, []);
  const [projectReady, setProjectReadyRaw] = useState(false);
  const projectReadyRef = useRef(false);
  const setProjectReady = useCallback((next: boolean) => {
    projectReadyRef.current = next;
    setProjectReadyRaw(next);
  }, []);
  const [projectInitialization, setProjectInitializationRaw] =
    useState<ProjectInitializationState>("loading-defaults");
  const projectInitializationRef = useRef<ProjectInitializationState>("loading-defaults");
  const setProjectInitialization = useCallback((next: ProjectInitializationState) => {
    projectInitializationRef.current = next;
    setProjectInitializationRaw(next);
  }, []);
  const [recovery, setRecoveryRaw] = useState<EditorProjectRecoveryState>({ status: "none" });
  const recoveryRef = useRef<EditorProjectRecoveryState>({ status: "none" });
  const setRecoveryState = useCallback((next: EditorProjectRecoveryState) => {
    recoveryRef.current = next;
    setRecoveryRaw(next);
  }, []);
  const canRunProjectOperation = useCallback(
    () => projectInitializationRef.current === "ready"
      && projectReadyRef.current
      && recoveryRef.current.status === "none",
    [],
  );
  const takingBackRef = useRef(false);
  const canAcceptUserMutation = useCallback(
    () => canRunProjectOperation() || takingBackRef.current,
    [canRunProjectOperation],
  );
  const [projectStatus, setProjectStatus] = useState<ProjectStatus>("draft");
  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const activeJobIdRef = useRef<string | null>(null);
  const noteActiveJobId = useCallback((jobId: string, forProjectId?: string | null) => {
    if (!jobId) return;
    if (forProjectId !== undefined && forProjectId !== currentProjectIdRef.current) return;
    activeJobIdRef.current = jobId;
  }, []);
  const [activeExportJobId, setActiveExportJobId] = useState<string | null>(null);
  const [appliedStyleSlug, setAppliedStyleSlug] = useState<string | null>(null);
  const [appliedStyleVersion, setAppliedStyleVersion] = useState<string | null>(null);
  const [appliedStyleSnapshot, setAppliedStyleSnapshot] = useState<AppliedStyleSnapshot | null>(null);
  // Read through a ref so `selectVideoTemplate` keeps a stable identity.
  const appliedStyleRef = useRef<{ projectId: string | null; snapshot: AppliedStyleSnapshot | null }>({
    projectId: null,
    snapshot: null,
  });
  useEffect(() => {
    appliedStyleRef.current = { projectId, snapshot: appliedStyleSnapshot };
  }, [projectId, appliedStyleSnapshot]);
  /** The customer left the applied style: stop naming it here and on the project. A failed
   *  request only means the banner returns on the next load — never a blocked edit. */
  const detachAppliedStyle = useCallback(() => {
    const styledProjectId = appliedStyleRef.current.projectId;
    setAppliedStyleSlug(null);
    setAppliedStyleVersion(null);
    setAppliedStyleSnapshot(null);
    if (!styledProjectId) return;
    void authenticatedFetch(`/api/editor-projects/${encodeURIComponent(styledProjectId)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ detachAppliedStyle: true }),
    }).catch(() => undefined);
  }, []);

  useEffect(() => {
    setBrandContentPreflightId(null);
    setHasPersistedVisualPin(false);
    setHasAdmittedVisualPin(false);
    setAppliedStyleSlug(null);
    setAppliedStyleVersion(null);
    setAppliedStyleSnapshot(null);
  }, [projectId]);
  // The new look only: a finished clip that is open here counts as seen, on every device.
  useEffect(() => {
    if (!projectReady || !projectId) return;
    return watchForFinishedClip(projectId, () => editorProjectSaveQueue.whenIdle(projectId));
  }, [projectId, projectReady]);
  const [latestVideoId, setLatestVideoId] = useState<string | null>(null);
  const [previewMediaState, setPreviewMediaState] = useState<ProjectMediaState | null>(null);

  // ── Step 1 ──
  const [projectTitle, setProjectTitle, setProjectTitleRaw] = useUserDraftState(
    d.projectTitle ?? DEFAULT_PROJECT.projectTitle, "projectTitle", effectiveDraftRef, canAcceptUserMutation, markUserDraftMutation,
  );
  const [mode, setMode, setModeRaw] = useUserDraftState<V2Mode>(
    d.mode ?? "script", "mode", effectiveDraftRef, canAcceptUserMutation, markUserDraftMutation,
  );
  const [narrativeSourceKind, , setNarrativeSourceKindRaw] = useUserDraftState<V2NarrativeSourceKind>(
    d.narrativeSourceKind ?? (d.mode === "upload" ? "upload-transcript" : "creator-script"),
    "narrativeSourceKind",
    effectiveDraftRef,
    canAcceptUserMutation,
    markUserDraftMutation,
  );
  const [createTile, , setCreateTileRaw] = useUserDraftState<CreateTile | undefined>(
    parseCreateTile(d.createTile), "createTile", effectiveDraftRef, canAcceptUserMutation, markUserDraftMutation,
  );
  // Handoff metadata is hydrated/reset with the project, never edited by a public setter.
  const [scriptTargetDurationSec, setScriptTargetDurationSecState] = useState<number | null>(null);
  const setScriptTargetDurationSecRaw = useCallback((value: number | null) => {
    // User edits stage effectiveDraftRef before the debounced buildDraft path.
    // Hydrated metadata must therefore travel with that snapshot as well as state.
    effectiveDraftRef.current = withUserDraftField(effectiveDraftRef.current, "scriptTargetDurationSec", value);
    setScriptTargetDurationSecState(value);
  }, []);
  const [script, setScript, setScriptRaw] = useUserDraftState(
    d.script ?? "", "script", effectiveDraftRef, canAcceptUserMutation, markUserDraftMutation,
  );
  /** URL คลิปที่อัปโหลด (โหมดใช้คลิปที่ถ่ายเอง) */
  const [clipUrlState, setClipUrlStateFromUser, setClipUrlStateRaw] = useUserDraftState(
    d.clipUrl ?? "", "clipUrl", effectiveDraftRef, canAcceptUserMutation, markUserDraftMutation,
  );
  const [clipDurationSecState, setClipDurationSecStateFromUser, setClipDurationSecStateRaw] = useUserDraftState(
    typeof d.clipDurationSec === "number" && Number.isFinite(d.clipDurationSec) && d.clipDurationSec > 0
      ? d.clipDurationSec
      : 0,
    "clipDurationSec",
    effectiveDraftRef,
    canAcceptUserMutation,
    markUserDraftMutation,
  );
  const setClipDurationSec = useCallback((sec: number) => {
    setClipDurationSecStateFromUser(Number.isFinite(sec) && sec > 0 ? sec : 0);
  }, [setClipDurationSecStateFromUser]);
  const setClipUrl = useCallback((url: string) => {
    if (!canAcceptUserMutation()) return;
    if (!url) setClipDurationSecStateRaw(0);
    setClipUrlStateFromUser(url);
  }, [canAcceptUserMutation, setClipDurationSecStateRaw, setClipUrlStateFromUser]);
  const clipUrl = clipUrlState;
  const clipDurationSec = clipDurationSecState;

  // ── Step 2 ──
  // default = วิดีโอสต็อก (ฟรี) — AutoMix/ภาพ AI ยัง Beta (admin เท่านั้น), วิดีโอ AI ยังไม่เปิด
  const [brollSource, setBrollSource, setBrollSourceRaw] = useUserDraftState<V2BrollSource>(
    d.brollSource ?? "stock", "brollSource", effectiveDraftRef, canAcceptUserMutation, markUserDraftMutation,
  );
  const [internalAiTester, setInternalAiTester] = useState(false);
  const [heroAiBeta, setHeroAiBeta] = useState(false);
  // Server-authoritative Hero AI Image admission. The API resolves internal,
  // Paid-Equivalent, and bounded Conversion Trial sources; the browser only
  // uses this projection for disclosure UX.
  const [heroAiImageEligible, setHeroAiImageEligible] = useState(false);
  const [heroAiImageAccess, setHeroAiImageAccess] = useState<
    NonNullable<NonNullable<MeData["featureAccess"]>["heroAiImage"]> | null
  >(null);
  const [brandVisualAllowed, setBrandVisualAllowed] = useState(false);
  // The LIBRARY capability (ADR 0059, wave 1b D1): pinning a Brand or a
  // ชุดสไตล์ is open to every plan. `brandVisualAllowed` stays the gate for
  // AI-image actions alone — see `resolveBrandLibraryClientAccess`.
  const [brandLibraryAllowed, setBrandLibraryAllowed] = useState(false);
  // The Style Pack pinned to this project, as reported by the visual-context
  // endpoint (a snapshot, never re-resolved from the catalog). Server state, so
  // it is NOT part of the saved draft: Step 2 only reads it, and the per-window
  // search sends the same mood back so the creator searches with exactly the
  // style the read-only line promised them.
  const [projectStylePack, setProjectStylePack] = useState<ProjectStylePack | null>(null);
  const [brandVisualCohort, setBrandVisualCohort] = useState<NonNullable<MeData["brandVisualCohort"]>>("off");
  const [brandVisualRolloutBucket, setBrandVisualRolloutBucket] = useState<number | null>(null);
  const [starterAiImageAllowance, setStarterAiImageAllowance] = useState<MeData["starterAiImageAllowance"]>(null);
  const [isActiveTrial, setIsActiveTrial] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);
  const [isPaidManagedKie, setIsPaidManagedKie] = useState(false);
  const [recommendedAutoMixDefault, setRecommendedAutoMixDefault] = useState(false);
  const [plan, setPlan] = useState<string | null>(null);
  /** HERO-16: false until a `/api/user/me` response has actually delivered a plan.
   *  A plan we never received must not be rendered as a plan that lacks a feature. */
  const [planResolved, setPlanResolved] = useState(false);
  const meRetryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** HERO-17: true once ME_RETRY_DELAYS_MS is spent with the plan still unknown.
   *  Until then an automatic attempt really is coming and the panel may say so. */
  const [meRetriesExhausted, setMeRetriesExhausted] = useState(false);
  const [meRetryPending, setMeRetryPending] = useState(false);
  /** Filled by the me-loading effect below so the manual retry applies a response
   *  through exactly the same path as the automatic one — two copies of that
   *  function would drift, and this one sets fifteen pieces of editor state. */
  const applyMeRef = useRef<((m: Awaited<ReturnType<typeof fetchMe>>) => void) | null>(null);
  const meRetryPendingRef = useRef(false);
  /** Task 7 badge: server launch-state signal (MANAGED_KIE && CREDITS_LIVE), independent
   *  of plan — lets locked AI-image UI show "เร็ว ๆ นี้" (not launched) instead of the
   *  "อัปเกรดเพื่อใช้ภาพ AI" upsell when the feature simply isn't live yet. */
  const [managedKieOn, setManagedKieOn] = useState(false);
  /** MANAGED_STOCK (#297): show the "bring your own stock key" nudge in Step 2.
   *  Server-computed (flag + eligibility + first export done); false otherwise. */
  const [managedStockKeyHint, setManagedStockKeyHint] = useState(false);
  const [voiceEngine, setVoiceEngine, setVoiceEngineRaw] = useUserDraftState<V2VoiceEngine>(
    parseTtsProvider(d.voiceEngine), "voiceEngine", effectiveDraftRef, canAcceptUserMutation, markUserDraftMutation,
  );
  const [geminiVoiceName, setGeminiVoiceName, setGeminiVoiceNameRaw] = useUserDraftState(
    d.geminiVoiceName ?? DEFAULT_GEMINI_VOICE, "geminiVoiceName", effectiveDraftRef, canAcceptUserMutation, markUserDraftMutation,
  );
  const [geminiVoiceStyle, setGeminiVoiceStyle, setGeminiVoiceStyleRaw] = useUserDraftState(
    d.geminiVoiceStyle ?? "neutral", "geminiVoiceStyle", effectiveDraftRef, canAcceptUserMutation, markUserDraftMutation,
  );
  // 3.8 + style beta flag (server-computed, never persisted in the draft).
  const [tts38Beta, setTts38Beta] = useState(false);
  const [voiceId, setVoiceId, setVoiceIdRaw] = useUserDraftState(
    d.voiceId ?? "", "voiceId", effectiveDraftRef, canAcceptUserMutation, markUserDraftMutation,
  );
  const [omniVoiceId, setOmniVoiceId, setOmniVoiceIdRaw] = useUserDraftState(
    d.omniVoiceId ?? "voice_01", "omniVoiceId", effectiveDraftRef, canAcceptUserMutation, markUserDraftMutation,
  );
  /** filename ของ system track ที่เลือก · "" = ยังไม่เลือก · null = ไม่ใส่เพลง */
  const [musicTrack, setMusicTrack, setMusicTrackRaw] = useUserDraftState<string | null>(
    d.musicTrack === undefined ? "" : d.musicTrack, "musicTrack", effectiveDraftRef, canAcceptUserMutation, markUserDraftMutation,
  );
  /** เพลงที่เลือกเป็นของระบบหรือของผู้ใช้ — ใช้เลือก path bgmFile ตอน submit */
  const [musicTrackKind, setMusicTrackKind, setMusicTrackKindRaw] = useUserDraftState<"system" | "user">(
    d.musicTrackKind ?? "system", "musicTrackKind", effectiveDraftRef, canAcceptUserMutation, markUserDraftMutation,
  );
  // ── Style Pack default track (Task 6, ADR 0058; hint-carry fix round 1) ──
  // applyDraft() stashes the pack's suggested mood here whenever an applied draft
  // has no chosen musicTrack yet; this hook loads the system track list itself
  // (independent of Step2Elements' own useBgm()) purely to resolve that one pick.
  //
  // `musicMoodDefaultHint` is real draft STATE (unlike the two refs below) so
  // buildDraft() can include it in every autosave while the pick is still
  // pending — otherwise a debounced autosave firing between applyDraft() and
  // the /api/music fetch resolving would persist musicTrack:"" with the hint
  // gone, permanently losing the retry. decideMusicMoodHintCarry() is the pure
  // decision of whether to keep carrying it; it drops once a track exists
  // (auto-picked or creator-chosen) and keeps carrying otherwise, even after a
  // "no match" attempt, so a later admin mood-tag can still be picked up.
  const [musicMoodDefaultHint, , setMusicMoodDefaultHintRaw] = useUserDraftState<MusicMood | null>(
    d.musicMoodDefault ?? null, "musicMoodDefault", effectiveDraftRef, canAcceptUserMutation, markUserDraftMutation,
  );
  // Refs (not state) so a stale-closure applyDraft call still sees the latest data.
  const musicMoodTracksRef = useRef<MusicTrackForMoodPick[] | null>(null);
  const pendingMusicMoodDefaultRef = useRef<MusicMood | null>(null);
  const applyMusicMoodDefaultIfPending = useCallback(() => {
    const mood = pendingMusicMoodDefaultRef.current;
    if (!mood) return;
    const tracks = musicMoodTracksRef.current;
    if (!tracks) return; // system track list not loaded yet — retried once it is
    pendingMusicMoodDefaultRef.current = null;
    // Never override a track the creator already chose (incl. an explicit "no music") —
    // and if one now exists (a race with the creator's own pick), the hint is consumed.
    const current = effectiveDraftRef.current.musicTrack;
    if (current !== undefined && current !== "") {
      setMusicMoodDefaultHintRaw(null);
      return;
    }
    const picked = pickDefaultMusicTrack(tracks, mood);
    if (picked) {
      setMusicTrackRaw(picked);
      setMusicTrackKindRaw("system");
      setMusicMoodDefaultHintRaw(null); // consumed — a track is now chosen
    }
    // else: no match found — leave the hint carrying so a future load can retry.
  }, [setMusicTrackRaw, setMusicTrackKindRaw, setMusicMoodDefaultHintRaw]);
  useEffect(() => {
    let cancelled = false;
    authenticatedFetch("/api/music").then(r => r.json()).then(data => {
      if (cancelled) return;
      musicMoodTracksRef.current = Array.isArray(data?.tracks) ? data.tracks : [];
      applyMusicMoodDefaultIfPending();
    }).catch(() => {
      if (!cancelled) musicMoodTracksRef.current = [];
    });
    return () => { cancelled = true; };
  }, [applyMusicMoodDefaultIfPending]);
  /** ระดับเสียงเพลง 0–1 · default 0.12 (ตรงกับ pipeline + editor v1) — ใต้เสียงพูด */
  const [bgmVolume, setBgmVolume, setBgmVolumeRaw] = useUserDraftState(
    d.bgmVolume ?? 0.12, "bgmVolume", effectiveDraftRef, canAcceptUserMutation, markUserDraftMutation,
  );
  const [useAvatar, setUseAvatar, setUseAvatarRaw] = useUserDraftState(
    d.useAvatar ?? false, "useAvatar", effectiveDraftRef, canAcceptUserMutation, markUserDraftMutation,
  );
  const [avatarId, setAvatarId, setAvatarIdRaw] = useUserDraftState(
    d.avatarId ?? "", "avatarId", effectiveDraftRef, canAcceptUserMutation, markUserDraftMutation,
  );
  const [avatarEngine, setAvatarEngine, setAvatarEngineRaw] = useUserDraftState<HeyGenAvatarEngine | "" | undefined>(
    d.avatarEngine ?? DEFAULT_PROJECT.avatarEngine, "avatarEngine", effectiveDraftRef, canAcceptUserMutation, markUserDraftMutation,
  );

  // ── ขั้นสูง (P6c) ──
  const [targetClipCount, setTargetClipCount, setTargetClipCountRaw] = useUserDraftState(
    d.targetClipCount ?? 0, "targetClipCount", effectiveDraftRef, canAcceptUserMutation, markUserDraftMutation,
  ); // 0 = auto
  // Hero AI Image default-8 guard (Task 5 fast-follow): plain session-only state (NOT
  // useUserDraftState — no server persistence needed) so a fresh page load always starts
  // untouched. Set true only by the count Segmented/number input itself; the Hero
  // AI Image selection handlers that apply the default-8 count must NEVER set this,
  // otherwise the programmatic default would look like a user edit and stop being
  // idempotent on repeated re-selection (see Step2Elements.tsx callers).
  const [heroCountTouched, setHeroCountTouched] = useState(false);
  const [avatarMode, setAvatarMode, setAvatarModeRaw] = useUserDraftState<V2AvatarMode>(
    d.avatarMode ?? "bookend", "avatarMode", effectiveDraftRef, canAcceptUserMutation, markUserDraftMutation,
  );
  const [avatarIntroSecs, setAvatarIntroSecs, setAvatarIntroSecsRaw] = useUserDraftState(
    d.avatarIntroSecs ?? 5, "avatarIntroSecs", effectiveDraftRef, canAcceptUserMutation, markUserDraftMutation,
  );
  const [avatarTailSecs, setAvatarTailSecs, setAvatarTailSecsRaw] = useUserDraftState(
    d.avatarTailSecs ?? 5, "avatarTailSecs", effectiveDraftRef, canAcceptUserMutation, markUserDraftMutation,
  );
  const [kieModel, setKieModel, setKieModelRaw] = useUserDraftState<KieImageModel | "">(
    (d.kieModel as KieImageModel | undefined) ?? "", "kieModel", effectiveDraftRef, canAcceptUserMutation, markUserDraftMutation,
  );
  const [autoMixProviders, setAutoMixProviders, setAutoMixProvidersRaw] = useUserDraftState<AutoMixImageProvider[]>(
    d.autoMixProviders ?? DEFAULT_AUTO_MIX_PROVIDERS, "autoMixProviders", effectiveDraftRef, canAcceptUserMutation, markUserDraftMutation,
  );
  const [brollRegionPreference, setBrollRegionPreference, setBrollRegionPreferenceRaw] = useUserDraftState<BrollRegionPreference>(
    d.brollRegionPreference ?? "auto", "brollRegionPreference", effectiveDraftRef, canAcceptUserMutation, markUserDraftMutation,
  );
  const [brollVisualStyle, setBrollVisualStyle, setBrollVisualStyleRaw] = useUserDraftState<BrollVisualStyle>(
    d.brollVisualStyle ?? "auto", "brollVisualStyle", effectiveDraftRef, canAcceptUserMutation, markUserDraftMutation,
  );
  const [logoOverlay, setLogoOverlay, setLogoOverlayRaw] = useUserDraftState<LogoOverlayConfig | undefined>(
    d.logoOverlay, "logoOverlay", effectiveDraftRef, canAcceptUserMutation, markUserDraftMutation,
  );
  const [brandSubtitleDefault, setBrandSubtitleDefault, setBrandSubtitleDefaultRaw] = useUserDraftState<SubtitleStylePresetConfig | undefined>(
    normalizeSubtitleStylePresetConfig(d.brandSubtitleDefault) ?? undefined,
    "brandSubtitleDefault",
    effectiveDraftRef,
    canAcceptUserMutation,
    markUserDraftMutation,
  );
  const [layerVisibility, setLayerVisibility, setLayerVisibilityRaw] = useUserDraftState<EditorLayerVisibility>(
    normalizeEditorLayerVisibility(d.layerVisibility),
    "layerVisibility",
    effectiveDraftRef,
    canAcceptUserMutation,
    markUserDraftMutation,
  );
  const [headlineHook, setHeadlineHook, setHeadlineHookRaw] = useUserDraftState<HeadlineHookConfig | undefined>(
    savedHeadlineHook(d.headlineHook) ?? undefined,
    "headlineHook",
    effectiveDraftRef,
    canAcceptUserMutation,
    markUserDraftMutation,
  );
  const [voiceVolume, setVoiceVolume, setVoiceVolumeRaw] = useUserDraftState<number | undefined>(
    undefined, // The saved draft is applied after mount, including an explicit mute.
    "voiceVolume",
    effectiveDraftRef,
    canAcceptUserMutation,
    markUserDraftMutation,
  );
  const [backgroundMusic, setBackgroundMusicFromUser, setBackgroundMusicRaw] = useUserDraftState<BackgroundMusicEdit | undefined>(
    normalizeBackgroundMusicEdit(d.backgroundMusic) ?? undefined,
    "backgroundMusic",
    effectiveDraftRef,
    canAcceptUserMutation,
    markUserDraftMutation,
  );
  const [ttsSpeedState, setTtsSpeedFromUser, setTtsSpeedRaw] = useUserDraftState<number | undefined>(
    typeof d.ttsSpeed === "number" && Number.isFinite(d.ttsSpeed) && d.ttsSpeed >= 0.85 && d.ttsSpeed <= 1.25 && d.ttsSpeed !== 1
      ? d.ttsSpeed
      : undefined,
    "ttsSpeed",
    effectiveDraftRef,
    canAcceptUserMutation,
    markUserDraftMutation,
  );
  const ttsSpeed = ttsSpeedState ?? 1;
  const setTtsSpeed = useCallback((speed: number) => {
    setTtsSpeedFromUser(
      typeof speed === "number" && Number.isFinite(speed) && speed >= 0.85 && speed <= 1.25 && speed !== 1
        ? Math.round(speed * 1000) / 1000
        : undefined,
    );
  }, [setTtsSpeedFromUser]);
  const [tightenState, setTightenFromUser, setTightenRaw] = useUserDraftState<boolean | undefined>(
    d.tighten === true ? true : undefined,
    "tighten",
    effectiveDraftRef,
    canAcceptUserMutation,
    markUserDraftMutation,
  );
  const tighten = tightenState === true;
  const setTighten = useCallback((enabled: boolean) => {
    setTightenFromUser(enabled ? true : undefined);
  }, [setTightenFromUser]);
  const [punchZoomState, setPunchZoomFromUser, setPunchZoomRaw] = useUserDraftState<boolean | undefined>(
    d.punchZoom === true ? true : undefined,
    "punchZoom",
    effectiveDraftRef,
    canAcceptUserMutation,
    markUserDraftMutation,
  );
  const punchZoom = punchZoomState === true;
  const setPunchZoom = useCallback((enabled: boolean) => {
    setPunchZoomFromUser(enabled ? true : undefined);
  }, [setPunchZoomFromUser]);
  const [clipUrlsState, setClipUrlsFromUser, setClipUrlsRaw] = useUserDraftState<string[] | undefined>(
    Array.isArray(d.clipUrls) && d.clipUrls.length > 0 ? d.clipUrls.filter((u): u is string => typeof u === "string" && u.length > 0) : undefined,
    "clipUrls",
    effectiveDraftRef,
    canAcceptUserMutation,
    markUserDraftMutation,
  );
  const [clipNamesState, setClipNamesFromUser, setClipNamesRaw] = useUserDraftState<string[] | undefined>(
    Array.isArray(d.clipNames) && d.clipNames.length > 0
      ? d.clipNames.map((n) => (typeof n === "string" ? n.trim().slice(0, 200) : "")).slice(0, 10)
      : undefined,
    "clipNames",
    effectiveDraftRef,
    canAcceptUserMutation,
    markUserDraftMutation,
  );
  const clipUrls = clipUrlsState && clipUrlsState.length > 0 ? clipUrlsState : clipUrl ? [clipUrl] : [];
  const clipNames = clipNamesState ?? [];
  const setClipNames = useCallback((names: string[]) => {
    const clean = names.map((n) => (typeof n === "string" ? n.trim().slice(0, 200) : "")).slice(0, 10);
    setClipNamesFromUser(clean.some(Boolean) ? clean : undefined);
  }, [setClipNamesFromUser]);
  const setClipUrls = useCallback((urls: string[]) => {
    const clean = urls.map((u) => u.trim()).filter(Boolean).slice(0, 10);
    setClipUrlsFromUser(clean.length > 1 ? clean : undefined);
    setClipUrlStateFromUser(clean[0] ?? "");
    if (clean.length === 0) {
      setClipDurationSecStateRaw(0);
      setClipNamesFromUser(undefined);
    }
  }, [setClipDurationSecStateRaw, setClipNamesFromUser, setClipUrlStateFromUser, setClipUrlsFromUser]);
  const [presenterFitState, setPresenterFitFromUser, setPresenterFitRaw] = useUserDraftState<"crop" | "contain" | undefined>(
    d.presenterFit === "contain" || d.presenterFit === "crop" ? d.presenterFit : undefined,
    "presenterFit",
    effectiveDraftRef,
    canAcceptUserMutation,
    markUserDraftMutation,
  );
  const presenterFit: "crop" | "contain" = presenterFitState === "contain" ? "contain" : "crop";
  const setPresenterFit = useCallback((fit: "crop" | "contain") => {
    setPresenterFitFromUser(fit === "contain" ? "contain" : undefined);
  }, [setPresenterFitFromUser]);
  const [templateIdState, setTemplateIdFromUser, setTemplateIdRaw] = useUserDraftState<ActiveStylePackId | undefined>(
    isActiveStylePackId(d.templateId) ? d.templateId : undefined,
    "templateId",
    effectiveDraftRef,
    canAcceptUserMutation,
    markUserDraftMutation,
  );
  const [sfxModeState, setSfxModeFromUser, setSfxModeRaw] = useUserDraftState<SfxMode | undefined>(
    isSfxMode(d.sfxMode) ? d.sfxMode : undefined,
    "sfxMode",
    effectiveDraftRef,
    canAcceptUserMutation,
    markUserDraftMutation,
  );
  const [brollTransitionState, setBrollTransitionFromUser, setBrollTransitionRaw] = useUserDraftState<BrollTransition | undefined>(
    isBrollTransition(d.brollTransition) ? d.brollTransition : undefined,
    "brollTransition",
    effectiveDraftRef,
    canAcceptUserMutation,
    markUserDraftMutation,
  );
  const [motionThemeIdState, setMotionThemeIdFromUser, setMotionThemeIdRaw] = useUserDraftState<MotionThemeId | null>(
    isMotionThemeId(d.motionThemeId) ? d.motionThemeId : null,
    "motionThemeId",
    effectiveDraftRef,
    canAcceptUserMutation,
    markUserDraftMutation,
  );
  const [motionMascotState, setMotionMascotFromUser, setMotionMascotRaw] = useUserDraftState<MotionMascotId | null>(
    isMotionMascotId(d.motionMascot) ? d.motionMascot : null,
    "motionMascot",
    effectiveDraftRef,
    canAcceptUserMutation,
    markUserDraftMutation,
  );
  const [styleCommunityWindowOverridesState, setStyleCommunityWindowOverridesFromUser, setStyleCommunityWindowOverridesRaw] =
    useUserDraftState<StyleCommunityWindowOverrideMap | undefined>(
      normalizeStyleCommunityWindowOverrides(d.styleCommunityWindowOverrides),
      "styleCommunityWindowOverrides",
      effectiveDraftRef,
      canAcceptUserMutation,
      markUserDraftMutation,
    );
  const [storyDirectorBriefState, setStoryDirectorBriefFromUser, setStoryDirectorBriefRaw] = useUserDraftState<string | undefined>(
    typeof d.storyDirectorBrief === "string" ? d.storyDirectorBrief : undefined,
    "storyDirectorBrief",
    effectiveDraftRef,
    canAcceptUserMutation,
    markUserDraftMutation,
  );
  const [storyBgVideosState, setStoryBgVideosFromUser, setStoryBgVideosRaw] = useUserDraftState<unknown[] | undefined>(
    Array.isArray(d.storyBgVideos) && d.storyBgVideos.length > 0 ? d.storyBgVideos : undefined,
    "storyBgVideos",
    effectiveDraftRef,
    canAcceptUserMutation,
    markUserDraftMutation,
  );
  const [storyOverlaysState, setStoryOverlaysFromUser, setStoryOverlaysRaw] = useUserDraftState<unknown[] | undefined>(
    Array.isArray(d.storyOverlays) && d.storyOverlays.length > 0 ? d.storyOverlays : undefined,
    "storyOverlays",
    effectiveDraftRef,
    canAcceptUserMutation,
    markUserDraftMutation,
  );
  const [dualTikTokExportState, setDualTikTokExportFromUser, setDualTikTokExportRaw] = useUserDraftState<boolean | undefined>(
    typeof d.dualTikTokExport === "boolean" ? d.dualTikTokExport : undefined,
    "dualTikTokExport",
    effectiveDraftRef,
    canAcceptUserMutation,
    markUserDraftMutation,
  );
  const [autoExportAfterPreviewState, setAutoExportAfterPreviewFromUser, setAutoExportAfterPreviewRaw] = useUserDraftState<boolean | undefined>(
    typeof d.autoExportAfterPreview === "boolean" ? d.autoExportAfterPreview : undefined,
    "autoExportAfterPreview",
    effectiveDraftRef,
    canAcceptUserMutation,
    markUserDraftMutation,
  );
  const [storyVoiceModeState, setStoryVoiceModeFromUser, setStoryVoiceModeRaw] = useUserDraftState<StoryVoiceMode | undefined>(
    isStoryVoiceMode(d.storyVoiceMode) ? d.storyVoiceMode : undefined,
    "storyVoiceMode",
    effectiveDraftRef,
    canAcceptUserMutation,
    markUserDraftMutation,
  );
  const [storyModelTierState, setStoryModelTierFromUser, setStoryModelTierRaw] = useUserDraftState<StoryDirectorModelTier | undefined>(
    d.storyModelTier === "flash" || d.storyModelTier === "neon" ? d.storyModelTier : undefined,
    "storyModelTier",
    effectiveDraftRef,
    canAcceptUserMutation,
    markUserDraftMutation,
  );
  const [storyMomentCaptionsState, setStoryMomentCaptionsFromUser, setStoryMomentCaptionsRaw] = useUserDraftState<StoryMomentCaption[] | undefined>(
    Array.isArray(d.storyMomentCaptions) && d.storyMomentCaptions.length > 0 ? d.storyMomentCaptions : undefined,
    "storyMomentCaptions",
    effectiveDraftRef,
    canAcceptUserMutation,
    markUserDraftMutation,
  );
  const templatePickedMusicRef = useRef<string | null>(null);
  const selectVideoTemplate = useCallback((nextId: ActiveStylePackId | null) => {
    if (!canAcceptUserMutation()) return;
    if (!nextId) {
      setSfxModeRaw(undefined);
      setBrollTransitionRaw(undefined);
      setBrandSubtitleDefaultRaw(undefined);
      setTemplateIdFromUser(undefined);
      return;
    }
    const defaults = resolveStep1TemplateDefaults(nextId, {
      currentHeadlineHook: headlineHook,
      scriptText: script,
    });
    setBrandSubtitleDefaultRaw(defaults.subtitleDefault);
    if (defaults.headlineHook) {
      setHeadlineHookRaw(defaults.headlineHook);
    }
    setSfxModeRaw(defaults.sfxMode);
    setBrollTransitionRaw(defaults.brollTransition);
    setPunchZoomRaw(defaults.punchZoom ? true : undefined);
    setTtsSpeedRaw(defaults.ttsSpeed !== 1 ? defaults.ttsSpeed : undefined);
    setGeminiVoiceStyleRaw(defaults.geminiVoiceStyle);
    const currentTrack = effectiveDraftRef.current.musicTrack;
    const canAutoPickMusic = currentTrack === undefined
      || currentTrack === ""
      || (templatePickedMusicRef.current !== null && currentTrack === templatePickedMusicRef.current);
    if (canAutoPickMusic) {
      if (musicMoodTracksRef.current) {
        const picked = pickDefaultMusicTrack(musicMoodTracksRef.current, defaults.musicMood);
        if (picked) {
          templatePickedMusicRef.current = picked;
          setMusicTrackRaw(picked);
          setMusicTrackKindRaw("system");
          setMusicMoodDefaultHintRaw(null);
          pendingMusicMoodDefaultRef.current = null;
        } else {
          setMusicMoodDefaultHintRaw(defaults.musicMood);
          pendingMusicMoodDefaultRef.current = defaults.musicMood;
        }
      } else {
        setMusicMoodDefaultHintRaw(defaults.musicMood);
        pendingMusicMoodDefaultRef.current = defaults.musicMood;
      }
    }
    setTemplateIdFromUser(nextId);
    if (templateSwitchLeavesAppliedStyle(appliedStyleRef.current.snapshot, nextId)) {
      detachAppliedStyle();
    }
  }, [
    canAcceptUserMutation,
    detachAppliedStyle,
    headlineHook,
    script,
    setBrandSubtitleDefaultRaw,
    setBrollTransitionRaw,
    setGeminiVoiceStyleRaw,
    setHeadlineHookRaw,
    setMusicMoodDefaultHintRaw,
    setMusicTrackKindRaw,
    setMusicTrackRaw,
    setPunchZoomRaw,
    setSfxModeRaw,
    setTemplateIdFromUser,
    setTtsSpeedRaw,
  ]);
  /** EP5 U7: the Post-phase music. `mirror` (default: `next`) is copied into the Step-2 music
   *  fields so a later re-render bakes the same track; `next = undefined` = back to the rendered
   *  video's own music (the caller passes that music as `mirror`). */
  const setBackgroundMusic = useCallback((
    next: BackgroundMusicEdit | undefined,
    mirror: BackgroundMusicEdit | undefined = next,
  ) => {
    if (!canAcceptUserMutation()) return;
    if (mirror) {
      const parsed = mirror.track === null ? null : backgroundMusicTrackFilename(mirror.track);
      setMusicTrackRaw(parsed ? parsed.filename : null);
      if (parsed) setMusicTrackKindRaw(parsed.kind);
      setBgmVolumeRaw(mirror.volume);
    }
    setBackgroundMusicFromUser(next);
  }, [canAcceptUserMutation, setBackgroundMusicFromUser, setBgmVolumeRaw, setMusicTrackKindRaw, setMusicTrackRaw]);
  // A Step-2 music change is a new choice for the NEXT render; it replaces the Post-phase edit
  // (otherwise the export would keep re-mixing the older pick over the newly rendered music).
  const setMusicTrackStep2 = useCallback<typeof setMusicTrack>((next) => {
    if (!canAcceptUserMutation()) return;
    setMusicTrack(next);
    setBackgroundMusicRaw(undefined);
  }, [canAcceptUserMutation, setMusicTrack, setBackgroundMusicRaw]);
  const setBgmVolumeStep2 = useCallback<typeof setBgmVolume>((next) => {
    if (!canAcceptUserMutation()) return;
    setBgmVolume(next);
    setBackgroundMusicRaw(undefined);
  }, [canAcceptUserMutation, setBgmVolume, setBackgroundMusicRaw]);
  // ── Mix preset (D5.1) — persisted project choices remain authoritative. A brand-new
  // paid project is seeded as "recommended" before its POST (see bootstrap below),
  // independently from the legacy internal managed-KIE gate. ──
  const [mixPreset, setMixPresetFromUser, setMixPresetRaw] = useUserDraftState<MixPreset>(
    d.mixPreset ?? "free", "mixPreset", effectiveDraftRef, canAcceptUserMutation, markUserDraftMutation,
  );
  /** เลือก preset → ขับ mixPreset + brollSource + autoMixProviders ให้สอดคล้องกัน
   *  (preset ≠ ฟรีล้วน ⇒ automix + provider set รวม kie-ai). weights ที่ส่งไป server
   *  มาจาก PRESET_WEIGHTS ใน useV2Job. */
  const setMixPreset = useCallback((preset: MixPreset) => {
    if (!canAcceptUserMutation()) return;
    setBrollSourceRaw(presetBrollSource(preset));
    const provs = PRESET_PROVIDERS[preset];
    if (provs) setAutoMixProvidersRaw(provs);
    setMixPresetFromUser(preset);
  }, [canAcceptUserMutation, setAutoMixProvidersRaw, setBrollSourceRaw, setMixPresetFromUser]);

  function buildDraft(): V2Draft {
    return {
      mode, narrativeSourceKind, script, scriptTargetDurationSec, clipUrl, clipDurationSec, brollSource, voiceEngine, geminiVoiceName, geminiVoiceStyle, voiceId, omniVoiceId,
      projectTitle,
      musicTrack, musicTrackKind, bgmVolume, useAvatar, avatarId,
      ...(avatarEngine ? { avatarEngine } : {}),
      musicMoodDefault: musicMoodDefaultHint,
      targetClipCount, avatarMode, avatarIntroSecs, avatarTailSecs,
      kieModel, autoMixProviders, mixPreset, brollRegionPreference, brollVisualStyle,
      logoOverlay,
      // Left out when unset: the autosave check refuses a key that holds undefined.
      ...(brandSubtitleDefault ? { brandSubtitleDefault } : {}),
      layerVisibility,
      ...headlineHookDraftFragment(headlineHook),
      ...(backgroundMusic ? { backgroundMusic } : {}),
      ...(isVoiceVolume(voiceVolume) ? { voiceVolume } : {}),
      ...(ttsSpeedState !== undefined ? { ttsSpeed: ttsSpeedState } : {}),
      ...(tightenState ? { tighten: true } : {}),
      ...(punchZoomState ? { punchZoom: true } : {}),
      ...(clipUrlsState && clipUrlsState.length > 1 ? { clipUrls: clipUrlsState } : {}),
      ...(clipNamesState && clipNamesState.some(Boolean) ? { clipNames: clipNamesState } : {}),
      ...(presenterFitState === "contain" ? { presenterFit: "contain" as const } : {}),
      ...(templateIdState ? { templateId: templateIdState } : {}),
      ...(sfxModeState ? { sfxMode: sfxModeState } : {}),
      ...(brollTransitionState ? { brollTransition: brollTransitionState } : {}),
      ...(motionThemeIdState ? { motionThemeId: motionThemeIdState } : {}),
      ...(motionMascotState ? { motionMascot: motionMascotState } : {}),
      ...(styleCommunityWindowOverridesState
        ? { styleCommunityWindowOverrides: styleCommunityWindowOverridesState }
        : {}),
      ...(storyDirectorBriefState ? { storyDirectorBrief: storyDirectorBriefState } : {}),
      ...(storyBgVideosState && storyBgVideosState.length > 0 ? { storyBgVideos: storyBgVideosState } : {}),
      ...(storyOverlaysState && storyOverlaysState.length > 0 ? { storyOverlays: storyOverlaysState } : {}),
      ...(storyVoiceModeState ? { storyVoiceMode: storyVoiceModeState } : {}),
      ...(storyModelTierState ? { storyModelTier: storyModelTierState } : {}),
      ...(storyMomentCaptionsState && storyMomentCaptionsState.length > 0 ? { storyMomentCaptions: storyMomentCaptionsState } : {}),
      ...(typeof dualTikTokExportState === "boolean" ? { dualTikTokExport: dualTikTokExportState } : {}),
      ...(typeof autoExportAfterPreviewState === "boolean" ? { autoExportAfterPreview: autoExportAfterPreviewState } : {}),
      // T9: pass through from effectiveDraftRef (never from React state — there is no
      // setter), so the field this hook never edits still rides every autosave/new-project
      // payload exactly as applyDraft() last hydrated it.
      ...(effectiveDraftRef.current.createdVia === "mcp" ? { createdVia: "mcp" as const } : {}),
      ...(createTile ? { createTile } : {}),
    };
  }

  function applyDraft(next: V2Draft) {
    draftRef.current = next;
    hasHydratedDraftRef.current = true;
    // T9 (ADR 0063): read-only pass-through. Only "mcp" survives — any other value
    // (a tampered local draft, a future/renamed origin) is dropped, never carried forward.
    effectiveDraftRef.current = withUserDraftField(
      effectiveDraftRef.current,
      "createdVia",
      next.createdVia === "mcp" ? "mcp" : undefined,
    );
    setCreateTileRaw(parseCreateTile(next.createTile));
    if (next.projectTitle !== undefined) setProjectTitleRaw(next.projectTitle || DEFAULT_PROJECT.projectTitle);
    if (next.mode) setModeRaw(next.mode);
    if (next.narrativeSourceKind) setNarrativeSourceKindRaw(next.narrativeSourceKind);
    if (next.script !== undefined) setScriptRaw(next.script);
    setScriptTargetDurationSecRaw(scriptTargetDuration(next.scriptTargetDurationSec));
    if (next.clipUrl !== undefined) setClipUrlStateRaw(next.clipUrl);
    if (next.clipDurationSec !== undefined) {
      setClipDurationSecStateRaw(Number.isFinite(next.clipDurationSec) && next.clipDurationSec > 0
        ? next.clipDurationSec
        : 0);
    }
    if (next.brollSource) setBrollSourceRaw(next.brollSource);
    if (next.voiceEngine) setVoiceEngineRaw(parseTtsProvider(next.voiceEngine));
    setGeminiVoiceNameRaw(
      typeof next.geminiVoiceName === "string" && next.geminiVoiceName.trim()
        ? next.geminiVoiceName.trim()
        : DEFAULT_GEMINI_VOICE,
    );
    if (next.geminiVoiceStyle !== undefined) setGeminiVoiceStyleRaw(resolveGeminiVoiceStyle(next.geminiVoiceStyle).id);
    if (next.voiceId !== undefined) setVoiceIdRaw(next.voiceId);
    if (next.omniVoiceId !== undefined) setOmniVoiceIdRaw(next.omniVoiceId);
    if (next.musicTrack !== undefined) setMusicTrackRaw(next.musicTrack);
    if (next.musicTrackKind) setMusicTrackKindRaw(next.musicTrackKind);
    // Style Pack default track: decideMusicMoodHintCarry() is the single pure
    // decision of whether this draft's mood hint is still "pending" (a hint
    // exists and no track is chosen yet — "" or absent; never `null`, which is
    // an explicit "no music" the creator already decided). While pending, the
    // hint is mirrored into state (musicMoodDefaultHint) so every subsequent
    // buildDraft()/autosave keeps carrying it until a pick actually lands —
    // fixing the race where an early autosave could otherwise drop the hint
    // for good. Resolves immediately if the system track list is already
    // loaded, else the fetch effect resolves it once it lands.
    const moodHintDecision = decideMusicMoodHintCarry({
      musicMoodDefault: next.musicMoodDefault,
      musicTrack: next.musicTrack,
    });
    if (moodHintDecision.carry) {
      setMusicMoodDefaultHintRaw(moodHintDecision.mood);
      pendingMusicMoodDefaultRef.current = moodHintDecision.mood;
      applyMusicMoodDefaultIfPending();
    } else {
      setMusicMoodDefaultHintRaw(null);
      pendingMusicMoodDefaultRef.current = null;
    }
    if (next.bgmVolume !== undefined) setBgmVolumeRaw(next.bgmVolume);
    if (next.useAvatar !== undefined) setUseAvatarRaw(next.useAvatar);
    if (next.avatarId !== undefined) setAvatarIdRaw(next.avatarId);
    // Missing is meaningful for saved projects created before engine selection existed:
    // their jobs must continue to take the legacy Avatar III route. New projects carry
    // EDITOR_DEFAULT_DRAFT.avatarEngine explicitly.
    setAvatarEngineRaw(next.avatarEngine);
    if (next.targetClipCount !== undefined) setTargetClipCountRaw(next.targetClipCount);
    if (next.avatarMode) setAvatarModeRaw(next.avatarMode);
    if (next.avatarIntroSecs !== undefined) setAvatarIntroSecsRaw(next.avatarIntroSecs);
    if (next.avatarTailSecs !== undefined) setAvatarTailSecsRaw(next.avatarTailSecs);
    if (next.kieModel !== undefined) setKieModelRaw(next.kieModel as KieImageModel | "");
    if (next.autoMixProviders) setAutoMixProvidersRaw(next.autoMixProviders);
    if (next.mixPreset) setMixPresetRaw(next.mixPreset);
    if (next.brollRegionPreference) setBrollRegionPreferenceRaw(next.brollRegionPreference);
    if (next.brollVisualStyle) setBrollVisualStyleRaw(next.brollVisualStyle);
    setLogoOverlayRaw(normalizeLogoOverlayConfig(next.logoOverlay) ?? undefined);
    setBrandSubtitleDefaultRaw(normalizeSubtitleStylePresetConfig(next.brandSubtitleDefault) ?? undefined);
    setLayerVisibilityRaw(normalizeEditorLayerVisibility(next.layerVisibility));
    setHeadlineHookRaw(savedHeadlineHook(next.headlineHook) ?? undefined);
    setBackgroundMusicRaw(normalizeBackgroundMusicEdit(next.backgroundMusic) ?? undefined);
    setVoiceVolumeRaw(isVoiceVolume(next.voiceVolume) ? next.voiceVolume : undefined);
    setTtsSpeedRaw(
      typeof next.ttsSpeed === "number" && Number.isFinite(next.ttsSpeed) && next.ttsSpeed >= 0.85 && next.ttsSpeed <= 1.25 && next.ttsSpeed !== 1
        ? Math.round(next.ttsSpeed * 1000) / 1000
        : undefined,
    );
    setTightenRaw(next.tighten === true ? true : undefined);
    setPunchZoomRaw(next.punchZoom === true ? true : undefined);
    setClipUrlsRaw(
      Array.isArray(next.clipUrls) && next.clipUrls.length > 1
        ? next.clipUrls.filter((u): u is string => typeof u === "string" && u.length > 0).slice(0, 10)
        : undefined,
    );
    setClipNamesRaw(
      Array.isArray(next.clipNames) && next.clipNames.length > 0
        ? next.clipNames.map((n) => (typeof n === "string" ? n.trim().slice(0, 200) : "")).slice(0, 10)
        : undefined,
    );
    setPresenterFitRaw(next.presenterFit === "contain" ? "contain" : undefined);
    setTemplateIdRaw(isActiveStylePackId(next.templateId) ? next.templateId : undefined);
    setSfxModeRaw(isSfxMode(next.sfxMode) ? next.sfxMode : undefined);
    setBrollTransitionRaw(isBrollTransition(next.brollTransition) ? next.brollTransition : undefined);
    setMotionThemeIdRaw(isMotionThemeId(next.motionThemeId) ? next.motionThemeId : null);
    setMotionMascotRaw(isMotionMascotId(next.motionMascot) ? next.motionMascot : null);
    setStyleCommunityWindowOverridesRaw(
      normalizeStyleCommunityWindowOverrides(next.styleCommunityWindowOverrides),
    );
    setStoryDirectorBriefRaw(typeof next.storyDirectorBrief === "string" ? next.storyDirectorBrief : undefined);
    setStoryBgVideosRaw(Array.isArray(next.storyBgVideos) && next.storyBgVideos.length > 0 ? next.storyBgVideos : undefined);
    setStoryOverlaysRaw(Array.isArray(next.storyOverlays) && next.storyOverlays.length > 0 ? next.storyOverlays : undefined);
    setStoryVoiceModeRaw(isStoryVoiceMode(next.storyVoiceMode) ? next.storyVoiceMode : undefined);
    setStoryModelTierRaw(next.storyModelTier === "flash" || next.storyModelTier === "neon" ? next.storyModelTier : undefined);
    setStoryMomentCaptionsRaw(Array.isArray(next.storyMomentCaptions) && next.storyMomentCaptions.length > 0 ? next.storyMomentCaptions : undefined);
    setDualTikTokExportRaw(typeof next.dualTikTokExport === "boolean" ? next.dualTikTokExport : undefined);
    setAutoExportAfterPreviewRaw(typeof next.autoExportAfterPreview === "boolean" ? next.autoExportAfterPreview : undefined);
  }

  // ── Autosave status (topbar hint) — observes the debounced persist effect below;
  //    "idle" until the first user-driven change, then "saving" → "saved". ──
  const [saveStatus, setSaveStatusRaw] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const saveStatusRef = useRef<"idle" | "saving" | "saved" | "error">("idle");
  const setSaveStatus = useCallback((next: "idle" | "saving" | "saved" | "error") => {
    if (saveStatusRef.current === next) return;
    saveStatusRef.current = next;
    setSaveStatusRaw(next);
  }, []);
  const [saveRevision, setSaveRevision] = useState(0);
  const [serverDraftVersion, setServerDraftVersion] = useState(0);
  const [bootstrapRetryRevision, setBootstrapRetryRevision] = useState(0);
  const autosaveGenerationRef = useRef(0);
  const autosaveLineageRef = useRef<AutosaveLineageTracker | null>(null);
  const latestDraftRef = useRef<EditorProjectAutosaveCandidate | null>(null);
  const localChoiceGenerationRef = useRef(0);
  const localChoiceAbortControllerRef = useRef<AbortController | null>(null);
  const lastPersistedUserMutationTokenRef = useRef(0);
  const lastHandledSaveRevisionRef = useRef(0);
  const latestQueuedSaveRef = useRef<{ projectId: string | null; revision: number | null }>({
    projectId: null,
    revision: null,
  });
  const retryProjectBootstrap = useCallback(() => {
    if (recoveryRef.current.status === "load-error") {
      setBootstrapRetryRevision((value) => value + 1);
    }
  }, []);
  const retryProjectSave = useCallback(() => {
    if (canRunProjectOperation()) setSaveRevision((revision) => revision + 1);
  }, [canRunProjectOperation]);
  const saveTriesRef = useRef(0);
  useEffect(() => {
    if (saveStatus === "saved") saveTriesRef.current = 0;
    if (!saveAgainMs || saveStatus !== "error") return;
    const again = () => {
      saveTriesRef.current += 1;
      retryProjectSave();
    };
    const timer = setTimeout(() => {
      if (navigator.onLine) again();
    }, saveAgainMs[Math.min(saveTriesRef.current, saveAgainMs.length - 1)]);
    window.addEventListener("online", again);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("online", again);
    };
  }, [retryProjectSave, saveAgainMs, saveStatus]);
  const mountedRef = useRef(false);
  const currentProjectIdRef = useRef<string | null>(projectId);
  currentProjectIdRef.current = projectId;
  const projectDraftFlushWaitersRef = useRef<Array<{
    projectId: string;
    resolve: (saved: boolean) => void;
  }>>([]);

  function projectDraftIsDurable(expectedProjectId: string): boolean {
    const tracker = autosaveLineageRef.current;
    return currentProjectIdRef.current === expectedProjectId
      && projectReadyRef.current
      && recoveryRef.current.status === "none"
      && tracker?.projectId === expectedProjectId
      && !tracker.blocked
      && (
        !tracker.latestLocal
        || tracker.latestLocal.fingerprint === tracker.confirmed.fingerprint
      );
  }

  /** The version of the draft on the server that this page's own stands on. Null: none is known. */
  const confirmedProjectRevision = useCallback((): number | null => {
    const tracker = autosaveLineageRef.current;
    return tracker && tracker.projectId === currentProjectIdRef.current ? tracker.confirmed.revision : null;
  }, []);

  function settleProjectDraftFlushWaiters(projectId: string | null, saved: boolean): void {
    const pending = projectDraftFlushWaitersRef.current;
    projectDraftFlushWaitersRef.current = [];
    for (const waiter of pending) {
      if (projectId !== null && waiter.projectId !== projectId) {
        projectDraftFlushWaitersRef.current.push(waiter);
      } else {
        waiter.resolve(saved);
      }
    }
  }

  const flushPendingProjectDraft = useCallback(async (): Promise<boolean> => {
    const flushProjectId = currentProjectIdRef.current;
    if (!flushProjectId || !canRunProjectOperation()) return false;
    await editorProjectSaveQueue.whenIdle(flushProjectId);
    if (
      currentProjectIdRef.current !== flushProjectId
      || !canRunProjectOperation()
    ) return false;
    if (projectDraftIsDurable(flushProjectId)) return true;
    return new Promise<boolean>((resolve) => {
      projectDraftFlushWaitersRef.current.push({ projectId: flushProjectId, resolve });
      setSaveStatus("saving");
      setSaveRevision((revision) => revision + 1);
    });
  }, [canRunProjectOperation]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      settleProjectDraftFlushWaiters(null, false);
      autosaveLineageRef.current?.issued.clear();
      autosaveGenerationRef.current += 1;
      autosaveLineageRef.current = null;
      latestDraftRef.current = null;
      stagedUserDraftMutationTokenRef.current = 0;
      localChoiceGenerationRef.current += 1;
      localChoiceAbortControllerRef.current?.abort();
      localChoiceAbortControllerRef.current = null;
      bootstrapGenerationRef.current += 1;
      bootstrapAbortControllerRef.current?.abort();
      bootstrapAbortControllerRef.current = null;
    };
  }, []);

  // ── Read-only wiring ──
  const [usage, setUsage] = useState<V2Usage | null>(null);
  const [avatarInfo, setAvatarInfo] = useState<V2AvatarInfo | null>(null);
  /** รายชื่อเสียง ElevenLabs ของผู้ใช้ (แสดงชื่อแทน Voice ID) · null = ยังไม่โหลด/โหลดไม่ได้ */
  const [elevenVoices, setElevenVoices] = useState<V2ElevenVoice[] | null>(null);
  /** รายชื่อเสียง OmniVoice · null = ยังไม่โหลด, [] = โหลดไม่สำเร็จ */
  const [omniVoices, setOmniVoices] = useState<V2OmniVoice[] | null>(null);
  const omniVoiceAvailability = useOmniVoiceAvailability();
  const omniVoiceEnabled = omniVoiceAvailability === true;
  const canUploadOwnMedia = plan === "PRO" || plan === "BUSINESS";
  // Brand Visual sells production capacity and profile count, not the ability
  // to express the profile. Treatment Free accounts may therefore inherit and
  // override their Brand Mark just like paid accounts. R12: the logo overlay
  // stays a PRO/BUSINESS-plan feature, so this reads the ADMITTED pin — every
  // plan can now pin without funding it, and a bare pin must not widen the
  // logo gate (mirrors `projectHasAdmittedPersistedPin` on the server).
  // HERO-16: an unresolved plan is its own state. `logoEligible` keeps meaning
  // "known to be entitled", so nothing here widens the gate; `logoEntitlement`
  // carries the third value so the panel can say "checking" instead of showing
  // a paying customer an upgrade prompt for a feature they already bought.
  const logoEntitlement: LogoEntitlementState = resolveLogoEntitlement({
    planResolved,
    plan,
    brandVisualAllowed,
    hasAdmittedVisualPin,
  });
  const logoEligible = logoEntitlement === "eligible";
  /** HERO-17: one more attempt, on the customer's initiative, after the automatic
   *  ladder has been spent. Bounded by construction — a single forced request per
   *  press and no timer, so this can never become a poll against a database
   *  HERO-10 already showed is contended. Undefined while an automatic retry is
   *  still coming, which is what lets the panel tell the truth about which it is. */
  const retryEntitlement = useCallback(async () => {
    if (meRetryPendingRef.current) return;
    meRetryPendingRef.current = true;
    setMeRetryPending(true);
    try {
      const m = await fetchMe(true);
      if (m) applyMeRef.current?.(m);
    } catch {
      // A failed manual retry leaves the panel exactly as it was: still stalled,
      // still offering the button. Nothing to report that the panel does not say.
    } finally {
      meRetryPendingRef.current = false;
      setMeRetryPending(false);
    }
  }, []);

  function clearProjectRecoveryData(clearProjectId: string): void {
    const storage = browserStorage();
    clearEditorProjectRecoveryJournal(storage, clearProjectId);
    try {
      const pointerKeys = new Set([PROJECT_ID_KEY, projectIdStorageKeyRef.current]);
      if ([...pointerKeys].some((key) => storage?.getItem(key) === clearProjectId)) {
        storage?.removeItem(DRAFT_KEY);
      }
    } catch { /* legacy cleanup is best-effort */ }
  }

  function applyServerProjectMetadata(project: Record<string, unknown>): void {
    const nextStatus = typeof project.status === "string" ? project.status as ProjectStatus : "draft";
    const nextActiveJobId = typeof project.activeJobId === "string" ? project.activeJobId : null;
    const nextActiveExportJobId = typeof project.activeExportJobId === "string" ? project.activeExportJobId : null;
    const nextLatestVideoId = typeof project.latestVideoId === "string" ? project.latestVideoId : null;
    const nextMedia = (project.previewMediaState as ProjectMediaState | null | undefined) ?? null;
    setProjectStatus((prev) => prev === nextStatus ? prev : nextStatus);
    activeJobIdRef.current = nextActiveJobId;
    setActiveJobId((prev) => prev === nextActiveJobId ? prev : nextActiveJobId);
    setActiveExportJobId((prev) => prev === nextActiveExportJobId ? prev : nextActiveExportJobId);
    setLatestVideoId((prev) => prev === nextLatestVideoId ? prev : nextLatestVideoId);
    setPreviewMediaState((prev) => JSON.stringify(prev) === JSON.stringify(nextMedia) ? prev : nextMedia);
    setHasPersistedVisualPin(project.hasPersistedVisualPin === true);
    setHasAdmittedVisualPin(project.hasAdmittedVisualPin === true);
    const nextAppliedSlug =
      typeof project.appliedStyleSlug === "string" ? project.appliedStyleSlug : null;
    const nextAppliedVersion =
      typeof project.appliedStyleVersion === "string" ? project.appliedStyleVersion : null;
    const nextAppliedSnapshot =
      parseAppliedStyleSnapshot(
        typeof project.appliedStyleSnapshotJson === "string"
          ? project.appliedStyleSnapshotJson
          : project.appliedStyleSnapshot && typeof project.appliedStyleSnapshot === "object"
            ? JSON.stringify(project.appliedStyleSnapshot)
            : null,
      );
    setAppliedStyleSlug((prev) => (prev === nextAppliedSlug ? prev : nextAppliedSlug));
    setAppliedStyleVersion((prev) => (prev === nextAppliedVersion ? prev : nextAppliedVersion));
    setAppliedStyleSnapshot((prev) =>
      JSON.stringify(prev) === JSON.stringify(nextAppliedSnapshot) ? prev : nextAppliedSnapshot,
    );
  }

  function serverCandidateForProject(
    expectedProjectId: string,
    project: Record<string, unknown>,
  ): RecoveryCandidate | null {
    if (project.id !== expectedProjectId) return null;
    const revision = typeof project.draftRevision === "number" ? project.draftRevision : null;
    const draft = draftOfProject(project);
    if (!draft || typeof draft !== "object" || Array.isArray(draft)) return null;
    return createRecoveryCandidate({
      projectId: expectedProjectId,
      draft,
      revision,
      updatedAt: typeof project.updatedAt === "string" ? project.updatedAt : null,
      trusted: true,
    });
  }

  const invalidateAutosaveLineage = useCallback(() => {
    settleProjectDraftFlushWaiters(null, false);
    autosaveLineageRef.current?.issued.clear();
    autosaveGenerationRef.current += 1;
    autosaveLineageRef.current = null;
    latestDraftRef.current = null;
    trustedResumeJournalRef.current = null;
    stagedUserDraftMutationTokenRef.current = 0;
  }, []);

  const invalidateLocalChoiceRequest = useCallback(() => {
    localChoiceGenerationRef.current += 1;
    localChoiceAbortControllerRef.current?.abort();
    localChoiceAbortControllerRef.current = null;
  }, []);

  const completeArchivedProject = useCallback((archivedProjectId: string): boolean => {
    if (!archivedProjectId || currentProjectIdRef.current !== archivedProjectId) return false;
    invalidateLocalChoiceRequest();
    invalidateAutosaveLineage();
    bootstrapGenerationRef.current += 1;
    bootstrapAbortControllerRef.current?.abort();
    bootstrapAbortControllerRef.current = null;
    accountDraftDefaultsAllowedRef.current = false;
    trustedResumeDraftRef.current = null;
    clearProjectRecoveryData(archivedProjectId);
    currentProjectIdRef.current = null;
    activeJobIdRef.current = null;
    setProjectId(null);
    setProjectReady(false);
    setRecoveryState({ status: "none" });
    setProjectInitialization("loading-defaults");
    try {
      const storage = browserStorage();
      storage?.removeItem(projectIdStorageKeyRef.current);
      storage?.removeItem(PROJECT_ID_KEY);
      storage?.removeItem(DRAFT_KEY);
    } catch {}
    return true;
  }, [invalidateAutosaveLineage, invalidateLocalChoiceRequest, setProjectInitialization, setRecoveryState]);

  const initializeAutosaveLineage = useCallback((
    nextProjectId: string,
    server: RecoveryCandidate,
  ): AutosaveLineageTracker | null => {
    if (server.revision === null) return null;
    const confirmed = createEditorProjectAutosaveCandidate({
      projectId: nextProjectId,
      revision: server.revision,
      draft: server.draft,
    });
    if (!confirmed) return null;
    const generation = autosaveGenerationRef.current + 1;
    autosaveLineageRef.current?.issued.clear();
    autosaveGenerationRef.current = generation;
    const tracker: AutosaveLineageTracker = {
      projectId: nextProjectId,
      confirmed,
      issued: new Map(),
      latestLocal: null,
      blocked: false,
      generation,
    };
    autosaveLineageRef.current = tracker;
    latestDraftRef.current = null;
    trustedResumeJournalRef.current = null;
    stagedUserDraftMutationTokenRef.current = 0;
    editorProjectSaveQueue.seedRevision(nextProjectId, confirmed.revision);
    return tracker;
  }, []);

  /** Adopt a server mutation that atomically changed both project semantics
   * and draft defaults (for example a Brand Revision pin). Rebase the local
   * autosave lineage before another debounced write can replay the stale draft
   * over that transaction. */
  function acceptAuthoritativeProjectSnapshot(project: Record<string, unknown>): boolean {
    const currentId = currentProjectIdRef.current;
    if (!currentId || project.id !== currentId) return false;
    const candidate = serverCandidateForProject(currentId, project);
    if (!candidate || candidate.revision === null) return false;
    const previousTracker = autosaveLineageRef.current;
    const pendingLocal = previousTracker
      && previousTracker.projectId === currentId
      && !previousTracker.blocked
      && previousTracker.latestLocal
      && previousTracker.latestLocal.fingerprint !== previousTracker.confirmed.fingerprint
      ? previousTracker.latestLocal
      : null;
    const rebasedLocal = pendingLocal && previousTracker
      ? createEditorProjectAutosaveCandidate({
          projectId: currentId,
          revision: candidate.revision,
          draft: rebasePendingUserDraft(
            previousTracker.confirmed.draft as V2Draft,
            pendingLocal.draft as V2Draft,
            candidate.draft as V2Draft,
          ),
        })
      : null;
    if (pendingLocal && !rebasedLocal) return false;
    invalidateLocalChoiceRequest();
    accountDraftDefaultsAllowedRef.current = false;
    trustedResumeDraftRef.current = null;
    applyDraft((rebasedLocal?.draft ?? candidate.draft) as V2Draft);
    const tracker = initializeAutosaveLineage(currentId, candidate);
    if (!tracker) return false;
    if (rebasedLocal) {
      tracker.latestLocal = rebasedLocal;
      latestDraftRef.current = rebasedLocal;
      stagedUserDraftMutationTokenRef.current = userDraftMutationTokenRef.current;
      writeEditorProjectRecoveryJournal(browserStorage(), {
        version: 1,
        projectId: currentId,
        ...(typeof project.activeJobId === "string" ? { baseJobId: project.activeJobId } : {}),
        baseRevision: candidate.revision,
        editedAt: new Date().toISOString(),
        draft: rebasedLocal.draft,
      });
    } else {
      lastPersistedUserMutationTokenRef.current = userDraftMutationTokenRef.current;
    }
    latestQueuedSaveRef.current = { projectId: null, revision: null };
    applyServerProjectMetadata(project);
    if (!rebasedLocal) clearProjectRecoveryData(currentId);
    setProjectReady(true);
    setProjectInitialization("ready");
    setSaveStatus(rebasedLocal ? "saving" : "saved");
    setRecoveryState({ status: "none" });
    if (rebasedLocal) setSaveRevision((revision) => revision + 1);
    return true;
  }
  const acceptAuthoritativeProjectSnapshotRef = useRef(acceptAuthoritativeProjectSnapshot);
  acceptAuthoritativeProjectSnapshotRef.current = acceptAuthoritativeProjectSnapshot;
  const reloadProjectFromServer = useCallback(async (): Promise<boolean> => {
    const targetId = currentProjectIdRef.current;
    if (!targetId) return false;
    await editorProjectSaveQueue.whenIdle(targetId);
    const controller = new AbortController();
    const loaded = await loadAuthoritativeEditorProjectDraft(targetId, controller.signal);
    if (!loaded || currentProjectIdRef.current !== targetId) return false;
    return acceptAuthoritativeProjectSnapshotRef.current(loaded.project);
  }, []);

  const ownsAutosaveLineage = useCallback((
    tracker: AutosaveLineageTracker,
    generation: number,
  ): boolean => mountedRef.current
    && currentProjectIdRef.current === tracker.projectId
    && autosaveLineageRef.current === tracker
    && tracker.generation === generation
    && autosaveGenerationRef.current === generation, []);

  const acknowledgeAutosaveCandidate = useCallback((
    tracker: AutosaveLineageTracker,
    candidate: EditorProjectAutosaveCandidate,
  ): void => {
    tracker.confirmed = candidate;
    pruneIssuedAutosaveSnapshotsThrough(tracker, candidate.revision);
    editorProjectSaveQueue.seedRevision(tracker.projectId, candidate.revision);
  }, []);

  const materializeAutosaveConflict = useCallback((input: {
    tracker: AutosaveLineageTracker;
    generation: number;
    server: EditorProjectAutosaveCandidate;
    requiresServerRefresh: boolean;
  }): boolean => {
    const { tracker, generation, server, requiresServerRefresh } = input;
    if (!ownsAutosaveLineage(tracker, generation)) return false;
    tracker.blocked = true;
    tracker.issued.clear();
    const latestLocal = tracker.latestLocal;
    const localCandidate = latestLocal
      ? createRecoveryCandidate({
          projectId: tracker.projectId,
          draft: latestLocal.draft,
          revision: latestLocal.revision,
          updatedAt: null,
          trusted: true,
        })
      : null;
    const serverCandidate = createRecoveryCandidate({
      projectId: tracker.projectId,
      draft: server.draft,
      revision: server.revision,
      updatedAt: null,
      trusted: true,
    });
    setProjectReady(false);
    setSaveStatus("error");
    if (!localCandidate || !serverCandidate) {
      setRecoveryState({
        status: "load-error",
        message: "ข้อมูลโปรเจกต์ไม่สมบูรณ์ กรุณาลองใหม่",
      });
      return false;
    }
    setRecoveryState({
      status: "conflict",
      local: localCandidate,
      server: serverCandidate,
      resolving: false,
      requiresServerRefresh,
      error: requiresServerRefresh
        ? "ยังยืนยันเวอร์ชันล่าสุดไม่ได้ กรุณาตรวจสอบอีกครั้ง"
        : null,
    });
    return true;
  }, [ownsAutosaveLineage, setRecoveryState]);

  const stageExplicitUserDraftMutation = useCallback((): void => {
    const projectId = currentProjectIdRef.current;
    const tracker = autosaveLineageRef.current;
    if (
      !mountedRef.current
      || !projectReadyRef.current
      || recoveryRef.current.status !== "none"
      || !projectId
      || !tracker
      || tracker.projectId !== projectId
      || tracker.blocked
    ) return;
    let latestLocal: EditorProjectAutosaveCandidate | null = null;
    try {
      latestLocal = createEditorProjectAutosaveCandidate({
        projectId,
        revision: tracker.confirmed.revision,
        draft: canonicalizeDraftLogoOverlay(effectiveDraftRef.current),
      });
    } catch {
      latestLocal = null;
    }
    if (!latestLocal) {
      tracker.blocked = true;
      tracker.issued.clear();
      tracker.latestLocal = null;
      latestDraftRef.current = null;
      stagedUserDraftMutationTokenRef.current = userDraftMutationTokenRef.current;
      setProjectReady(false);
      setSaveStatus("error");
      setRecoveryState({
        status: "load-error",
        message: "ข้อมูลฉบับแก้ไขไม่สมบูรณ์ กรุณาลองโหลดโปรเจกต์อีกครั้ง",
      });
      return;
    }
    tracker.latestLocal = latestLocal;
    latestDraftRef.current = latestLocal;
    stagedUserDraftMutationTokenRef.current = userDraftMutationTokenRef.current;
    // HERO-46: batch saveStatus="saving" synchronously into the discrete input commit
    // (SyncLane) instead of queuing a DefaultLane state update from the passive autosave
    // useEffect, which incremented React's nestedUpdateCount across rapid insertText bursts.
    setSaveStatus("saving");
    const journalBaseJobId = activeJobIdRef.current ?? activeJobId;
    const journalWritten = writeEditorProjectRecoveryJournal(browserStorage(), {
      version: 1,
      projectId,
      ...(journalBaseJobId ? { baseJobId: journalBaseJobId } : {}),
      baseRevision: tracker.confirmed.revision,
      editedAt: new Date().toISOString(),
      draft: latestLocal.draft,
    });
    if (!journalWritten) clearEditorProjectRecoveryJournal(browserStorage(), projectId);
  }, [activeJobId, setRecoveryState, setSaveStatus]);
  stageExplicitUserDraftMutationRef.current = stageExplicitUserDraftMutation;

  /** Two versions wait for an answer, and nothing can be changed. Only what a hand had moved and let go of goes back: `run`
   *  puts it back with the setters above, and the version of this page is without it. False: not while an answer is on its way. */
  const takeBackInConflict = useCallback((run: () => boolean): boolean => {
    const conflict = recoveryRef.current;
    const projectId = currentProjectIdRef.current;
    const tracker = autosaveLineageRef.current;
    if (conflict.status !== "conflict" || conflict.resolving || !projectId || tracker?.projectId !== projectId || !tracker.latestLocal) return false;
    takingBackRef.current = true;
    try {
      if (!run()) return false;
    } finally {
      takingBackRef.current = false;
    }
    const latestLocal = createEditorProjectAutosaveCandidate({
      projectId, revision: tracker.confirmed.revision, draft: canonicalizeDraftLogoOverlay(effectiveDraftRef.current),
    });
    const local = latestLocal && createRecoveryCandidate({
      projectId, draft: latestLocal.draft, revision: conflict.local.revision, updatedAt: conflict.local.updatedAt, trusted: conflict.local.trusted,
    });
    if (!local) return false;
    tracker.latestLocal = latestLocal;
    latestDraftRef.current = latestLocal;
    setRecoveryState({ ...conflict, local });
    const journalWritten = writeEditorProjectRecoveryJournal(browserStorage(), {
      version: 1, projectId, baseRevision: tracker.confirmed.revision, editedAt: new Date().toISOString(), draft: latestLocal.draft,
    });
    if (!journalWritten) clearEditorProjectRecoveryJournal(browserStorage(), projectId);
    return true;
  }, [setRecoveryState]);

  const createServerProject = useCallback(async (
    draft: V2Draft,
    options: { isCurrent?: () => boolean; signal?: AbortSignal } = {},
  ) => {
    const isCurrent = options.isCurrent ?? (() => true);
    const failOwnedCreation = () => {
      if (!isCurrent() || options.signal?.aborted) return;
      setProjectReady(false);
      setProjectInitialization("error");
      setSaveStatus("error");
      setRecoveryState({ status: "load-error", message: "สร้างโปรเจกต์ไม่สำเร็จ กรุณาลองใหม่" });
    };
    try {
      const res = await authenticatedFetch("/api/editor-projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: draft.projectTitle ?? DEFAULT_PROJECT.projectTitle, draft }),
        signal: options.signal,
      });
      if (!isCurrent()) return null;
      if (!res.ok) {
        failOwnedCreation();
        return null;
      }
      const data = await res.json();
      if (!isCurrent()) return null;
      const id = typeof data?.project?.id === "string" ? data.project.id : null;
      if (!id) {
        failOwnedCreation();
        return null;
      }
      const createdProject = data.project as Record<string, unknown>;
      const serverCandidate = serverCandidateForProject(id, createdProject);
      if (!serverCandidate || !initializeAutosaveLineage(id, serverCandidate)) {
        failOwnedCreation();
        return null;
      }
      setProjectId(id);
      setProjectReady(true);
      setProjectInitialization("ready");
      setRecoveryState({ status: "none" });
      if (typeof data?.project?.status === "string") setProjectStatus(data.project.status as ProjectStatus);
      const createdActiveJobId = typeof data?.project?.activeJobId === "string" ? data.project.activeJobId : null;
      activeJobIdRef.current = createdActiveJobId;
      setActiveJobId(createdActiveJobId);
      setActiveExportJobId(typeof data?.project?.activeExportJobId === "string" ? data.project.activeExportJobId : null);
      setLatestVideoId(typeof data?.project?.latestVideoId === "string" ? data.project.latestVideoId : null);
      setPreviewMediaState((data?.project?.previewMediaState as ProjectMediaState | null | undefined) ?? null);
      try {
        const storage = browserStorage();
        storage?.setItem(projectIdStorageKeyRef.current, id);
        if (projectIdStorageKeyRef.current !== PROJECT_ID_KEY) storage?.removeItem(PROJECT_ID_KEY);
        storage?.removeItem(DRAFT_KEY);
      } catch {}
      return id;
    } catch {
      failOwnedCreation();
      return null;
    }
  }, [initializeAutosaveLineage, setProjectInitialization, setRecoveryState]);

  const resetProject = useCallback(async (): Promise<string | null> => {
    invalidateLocalChoiceRequest();
    invalidateAutosaveLineage();
    const resetGeneration = bootstrapGenerationRef.current + 1;
    bootstrapGenerationRef.current = resetGeneration;
    bootstrapAbortControllerRef.current?.abort();
    const resetController = new AbortController();
    bootstrapAbortControllerRef.current = resetController;
    const isCurrentReset = () => mountedRef.current
      && bootstrapGenerationRef.current === resetGeneration
      && bootstrapAbortControllerRef.current === resetController
      && !resetController.signal.aborted;
    accountDraftDefaultsAllowedRef.current = false;
    trustedResumeDraftRef.current = null;
    setProjectReady(false);
    setProjectInitialization("loading-defaults");
    let accountDefault: LogoOverlayConfig | null;
    let accountVideoDefaults: AccountVideoDefaults;
    try {
      [accountDefault, accountVideoDefaults] = await Promise.all([
        loadAccountLogoDefault(),
        loadAccountVideoDefaults(),
      ]);
    } catch {
      if (!isCurrentReset()) return null;
      setProjectInitialization("error");
      setSaveStatus("error");
      setRecoveryState({ status: "load-error", message: "โหลดค่าเริ่มต้นไม่สำเร็จ กรุณาลองใหม่" });
      return null;
    }
    if (!isCurrentReset()) return null;
    setProjectInitialization("creating-project");
    const nextPreset = recommendedAutoMixDefault ? "recommended" : DEFAULT_PROJECT.mixPreset;
    const inherited = logoOverlayForNewProject({
      hasExistingDraft: false,
      accountDefault,
    });
    const nextDraft: V2Draft = {
      ...DEFAULT_PROJECT,
      autoMixProviders: [...(PRESET_PROVIDERS[nextPreset] ?? DEFAULT_PROJECT.autoMixProviders)],
      brollSource: presetBrollSource(nextPreset),
      mixPreset: nextPreset,
      voiceEngine: accountVideoDefaults.voiceEngine,
      geminiVoiceName: accountVideoDefaults.geminiVoiceName,
      voiceId: accountVideoDefaults.voiceId,
      omniVoiceId: DEFAULT_PROJECT.omniVoiceId,
      avatarId: accountVideoDefaults.avatarId,
      ...(inherited ? { logoOverlay: inherited } : {}),
    };
    draftRef.current = nextDraft;
    hasHydratedDraftRef.current = true;
    lastPersistedUserMutationTokenRef.current = userDraftMutationTokenRef.current;
    lastHandledSaveRevisionRef.current = saveRevision;
    latestQueuedSaveRef.current = { projectId: null, revision: null };
    if (projectId) clearProjectRecoveryData(projectId);
    setProjectId(null);
    setRecoveryState({ status: "none" });
    setProjectStatus("draft");
    activeJobIdRef.current = null;
    setActiveJobId(null);
    setActiveExportJobId(null);
    setLatestVideoId(null);
    setPreviewMediaState(null);
    try {
      const storage = browserStorage();
      storage?.removeItem(DRAFT_KEY);
      storage?.removeItem(projectIdStorageKeyRef.current);
      storage?.removeItem(PROJECT_ID_KEY);
    } catch {}

    setModeRaw(DEFAULT_PROJECT.mode);
    setProjectTitleRaw(DEFAULT_PROJECT.projectTitle);
    setScriptRaw(DEFAULT_PROJECT.script);
    setScriptTargetDurationSecRaw(null);
    setClipUrlStateRaw(DEFAULT_PROJECT.clipUrl);
    setClipDurationSecStateRaw(DEFAULT_PROJECT.clipDurationSec);
    setVoiceEngineRaw(accountVideoDefaults.voiceEngine);
    setGeminiVoiceNameRaw(accountVideoDefaults.geminiVoiceName);
    setVoiceIdRaw(accountVideoDefaults.voiceId);
    setOmniVoiceIdRaw(DEFAULT_PROJECT.omniVoiceId);
    setMusicTrackRaw(DEFAULT_PROJECT.musicTrack);
    setMusicTrackKindRaw(DEFAULT_PROJECT.musicTrackKind);
    setBgmVolumeRaw(DEFAULT_PROJECT.bgmVolume);
    setUseAvatarRaw(DEFAULT_PROJECT.useAvatar);
    setAvatarIdRaw(accountVideoDefaults.avatarId);
    setAvatarEngineRaw(DEFAULT_PROJECT.avatarEngine);
    setAvatarInfo(null);
    setTargetClipCountRaw(DEFAULT_PROJECT.targetClipCount);
    setAvatarModeRaw(DEFAULT_PROJECT.avatarMode);
    setAvatarIntroSecsRaw(DEFAULT_PROJECT.avatarIntroSecs);
    setAvatarTailSecsRaw(DEFAULT_PROJECT.avatarTailSecs);
    setKieModelRaw(DEFAULT_PROJECT.kieModel);
    setAutoMixProvidersRaw([...(PRESET_PROVIDERS[nextPreset] ?? DEFAULT_PROJECT.autoMixProviders)]);
    setBrollSourceRaw(presetBrollSource(nextPreset));
    setBrollRegionPreferenceRaw(DEFAULT_PROJECT.brollRegionPreference);
    setBrollVisualStyleRaw(DEFAULT_PROJECT.brollVisualStyle);
    setMixPresetRaw(nextPreset);
    setLogoOverlayRaw(inherited);
    setBrandSubtitleDefaultRaw(undefined);
    setLayerVisibilityRaw(normalizeEditorLayerVisibility(nextDraft.layerVisibility));
    setHeadlineHookRaw(undefined);
    setBackgroundMusicRaw(undefined);
    setVoiceVolumeRaw(undefined);
    setTemplateIdRaw(undefined);
    setSfxModeRaw(undefined);
    setBrollTransitionRaw(undefined);
    setMotionThemeIdRaw(null);
    setMotionMascotRaw(null);
    setStyleCommunityWindowOverridesRaw(undefined);
    setAppliedStyleSlug(null);
    setAppliedStyleVersion(null);
    setAppliedStyleSnapshot(null);
    templatePickedMusicRef.current = null;
    // Fix round 1 (PR-B whole-branch review, B3): createdVia has no setXRaw of its own
    // (T9 — it is never a user edit), so it is not touched by any of the setXRaw calls
    // above and would otherwise survive this reset from an open Agent-created Project
    // into the brand-new web project, autosaving createdVia:"mcp" forever.
    effectiveDraftRef.current = withUserDraftField(effectiveDraftRef.current, "createdVia", undefined);
    setCreateTileRaw(undefined);
    setSaveStatus("idle");
    return await createServerProject(nextDraft, {
      isCurrent: isCurrentReset,
      signal: resetController.signal,
    });
  }, [createServerProject, invalidateAutosaveLineage, invalidateLocalChoiceRequest, projectId, recommendedAutoMixDefault, saveRevision, setProjectInitialization, setRecoveryState, setScriptTargetDurationSecRaw, setVoiceVolumeRaw]);

  useEffect(() => {
    let alive = true;
    invalidateLocalChoiceRequest();
    invalidateAutosaveLineage();
    const generation = bootstrapGenerationRef.current + 1;
    bootstrapGenerationRef.current = generation;
    bootstrapAbortControllerRef.current?.abort();
    const controller = new AbortController();
    bootstrapAbortControllerRef.current = controller;
    setProjectReady(false);
    setProjectInitialization("loading-defaults");
    const isCurrentBootstrap = () => alive
      && mountedRef.current
      && bootstrapGenerationRef.current === generation
      && bootstrapAbortControllerRef.current === controller
      && !controller.signal.aborted;
    async function ensureServerProject() {
      const storage = browserStorage();
      try {
        const rememberedAccountId = storage?.getItem(PROJECT_ACCOUNT_KEY) ?? null;
        projectIdStorageKeyRef.current = scopedProjectIdKey(rememberedAccountId);
      } catch {}
      const storedLocalDraft = loadDraft();
      const searchParams = new URLSearchParams(window.location.search);
      const urlProjectId = givenProjectId || searchParams.get("projectId");
      const resumeVideoId = !urlProjectId ? searchParams.get("resume")?.trim() || null : null;
      if (searchParams.get("empty") === "1" && !urlProjectId && !resumeVideoId) {
        accountDraftDefaultsAllowedRef.current = false;
        trustedResumeDraftRef.current = null;
        setProjectId(null);
        setProjectReady(false);
        setProjectStatus("draft");
        activeJobIdRef.current = null;
        setActiveJobId(null);
        setActiveExportJobId(null);
        setLatestVideoId(null);
        setPreviewMediaState(null);
        setSaveStatus("idle");
        setRecoveryState({ status: "none" });
        setProjectInitialization("empty");
        try {
          storage?.removeItem(PROJECT_ID_KEY);
          storage?.removeItem(projectIdStorageKeyRef.current);
          storage?.removeItem(DRAFT_KEY);
        } catch {}
        return;
      }
      let storedProjectId: string | null = null;
      try {
        storedProjectId = storage?.getItem(projectIdStorageKeyRef.current)
          ?? storage?.getItem(PROJECT_ID_KEY)
          ?? null;
      } catch {}

      let explicitProjectId = urlProjectId;
      let resumedFromVideo = false;
      if (resumeVideoId) {
        accountDraftDefaultsAllowedRef.current = false;
        trustedResumeDraftRef.current = null;
        setRecoveryState({ status: "loading" });
        setProjectId(null);
        setProjectReady(false);
        setSaveStatus("idle");
        const lookup = await readVideoProject(resumeVideoId, controller.signal, RESUME_VIDEO_TIMEOUT_MS);
        if (!isCurrentBootstrap()) return;
        if (lookup.status !== "found") {
          setProjectReady(false);
          setProjectInitialization("error");
          setSaveStatus("error");
          setRecoveryState({
            status: "load-error",
            message: lookup.status === "not_found"
              ? "ไม่พบคลิปนี้"
              : "โหลดโปรเจกต์ไม่สำเร็จ กรุณาลองใหม่",
            ...(lookup.status === "not_found" ? { notFound: true as const } : {}),
          });
          return;
        }
        explicitProjectId = lookup.projectId;
        resumedFromVideo = true;
      }

      let existingProjectId = explicitProjectId || storedProjectId;

      if (existingProjectId) {
        accountDraftDefaultsAllowedRef.current = false;
        trustedResumeDraftRef.current = null;
        setRecoveryState({ status: "loading" });
        setProjectId(existingProjectId);
        setProjectReady(false);
        setSaveStatus("idle");
        await editorProjectSaveQueue.whenIdle(existingProjectId);
        if (!isCurrentBootstrap()) return;
        let response: Response | null = null;
        try {
          response = await authenticatedFetch(
            `/api/editor-projects/${encodeURIComponent(existingProjectId)}`,
            { cache: "no-store", signal: controller.signal },
          );
        } catch { /* handled by the fail-closed branch */ }
        if (!isCurrentBootstrap()) return;
        // A 404 from an implicit browser pointer is stale local state, not a broken
        // account. Clear only that pointer, then recover to the most recent active
        // project. Explicit URL links (including ?resume=) remain fail-closed and
        // 5xx/network errors retain the pointer so Retry targets the same project.
        if (response?.status === 404 && !explicitProjectId && storedProjectId === existingProjectId) {
          const staleProjectId = existingProjectId;
          let listResponse: Response | null = null;
          try {
            listResponse = await authenticatedFetch("/api/editor-projects", {
              cache: "no-store",
              signal: controller.signal,
            });
          } catch { /* visible load error below */ }
          if (!isCurrentBootstrap()) return;
          const listPayload = listResponse?.ok
            ? await listResponse.json().catch(() => null)
            : null;
          if (!isCurrentBootstrap()) return;
          if (listResponse?.ok) {
            // Only forget the stale pointer once the authoritative list is available.
            // If listing itself is down, keeping it gives Retry deterministic provenance
            // instead of falling through and auto-creating an unrelated project.
            clearEditorProjectRecoveryJournal(storage, staleProjectId);
            try {
              for (const key of new Set([PROJECT_ID_KEY, projectIdStorageKeyRef.current])) {
                if (storage?.getItem(key) === staleProjectId) storage.removeItem(key);
              }
              storage?.removeItem(DRAFT_KEY);
            } catch {}

            const fallbackIds = Array.isArray(listPayload?.projects)
              ? listPayload.projects.flatMap((item: unknown) => (
                  !!item && typeof item === "object" && typeof (item as { id?: unknown }).id === "string"
                    ? [(item as { id: string }).id]
                    : []
                ))
              : [];
            let selectedFallback = false;
            let retryFallback = false;
            for (const fallbackId of fallbackIds) {
              let candidateResponse: Response | null = null;
              try {
                candidateResponse = await authenticatedFetch(
                  `/api/editor-projects/${encodeURIComponent(fallbackId)}`,
                  { cache: "no-store", signal: controller.signal },
                );
              } catch { candidateResponse = null; }
              if (!isCurrentBootstrap()) return;
              if (candidateResponse?.ok) {
                existingProjectId = fallbackId;
                response = candidateResponse;
                selectedFallback = true;
                break;
              }
              if (!candidateResponse || candidateResponse.status !== 404) {
                // The list says this project is active, but its detail endpoint is
                // temporarily unavailable. Retain it as the exact Retry target.
                existingProjectId = fallbackId;
                response = candidateResponse;
                retryFallback = true;
                try { storage?.setItem(projectIdStorageKeyRef.current, fallbackId); } catch {}
                break;
              }
            }
            if (selectedFallback || retryFallback) {
              setProjectId(existingProjectId);
            } else {
              currentProjectIdRef.current = null;
              setProjectId(null);
              setProjectReady(false);
              setProjectStatus("draft");
              activeJobIdRef.current = null;
              setActiveJobId(null);
              setActiveExportJobId(null);
              setLatestVideoId(null);
              setPreviewMediaState(null);
              setSaveStatus("idle");
              setRecoveryState({ status: "none" });
              setProjectInitialization("empty");
              return;
            }
          }
        }
        if (!response || !response.ok) {
          setProjectReady(false);
          setProjectInitialization("error");
          setSaveStatus("error");
          setRecoveryState({
            status: "load-error",
            message: response?.status === 404
              ? "ไม่พบโปรเจกต์นี้ กรุณาตรวจสอบลิงก์หรือลองใหม่"
              : "โหลดโปรเจกต์ไม่สำเร็จ กรุณาลองใหม่",
            ...(response?.status === 404 ? { notFound: true as const } : {}),
          });
          return;
        }
        if (!existingProjectId) return;
        const resolvedProjectId = existingProjectId;
        const data = await response.json().catch(() => null);
        if (!isCurrentBootstrap()) return;
        const project = data?.project as Record<string, unknown> | null | undefined;
        if (
          !project
          || project.id !== resolvedProjectId
          || typeof project.draftRevision !== "number"
          || !Number.isSafeInteger(project.draftRevision)
          || project.draftRevision < 0
          || project.draftRevision > 2_147_483_647
        ) {
          setProjectReady(false);
          setProjectInitialization("error");
          setSaveStatus("error");
          setRecoveryState({ status: "load-error", message: "ข้อมูลโปรเจกต์ไม่สมบูรณ์ กรุณาลองใหม่" });
          return;
        }
        const journal = readEditorProjectRecoveryJournal(storage, resolvedProjectId);
        const legacyLocalDraft = storedProjectId === resolvedProjectId && storedLocalDraft
          ? canonicalizeDraftLogoOverlay(storedLocalDraft)
          : null;
        const decision = decideEditorProjectBootstrap({
          projectId: resolvedProjectId,
          serverRevision: project.draftRevision,
          revisionWatermark: editorProjectSaveQueue.revisionWatermark(resolvedProjectId),
          journal,
          legacyLocalDraft,
        });
        const serverCandidate = serverCandidateForProject(resolvedProjectId, project);
        if (!serverCandidate) {
          setProjectReady(false);
          setProjectInitialization("error");
          setSaveStatus("error");
          setRecoveryState({ status: "load-error", message: "ข้อมูลโปรเจกต์ไม่สมบูรณ์ กรุณาลองใหม่" });
          return;
        }
        editorProjectSaveQueue.seedRevision(project.id as string, project.draftRevision);
        const tracker = initializeAutosaveLineage(resolvedProjectId, serverCandidate);
        if (!tracker) {
          setProjectReady(false);
          setProjectInitialization("error");
          setSaveStatus("error");
          setRecoveryState({ status: "load-error", message: "ข้อมูลโปรเจกต์ไม่สมบูรณ์ กรุณาลองใหม่" });
          return;
        }
        setProjectId(project.id as string);
        applyServerProjectMetadata(project);
        try {
          storage?.setItem(projectIdStorageKeyRef.current, project.id as string);
          if (projectIdStorageKeyRef.current !== PROJECT_ID_KEY) storage?.removeItem(PROJECT_ID_KEY);
        } catch {}

        // A reload can lose the acknowledgement after PATCH committed. Compare
        // both raw drafts to the confirmed one: a filled title or a discarded
        // logo must never hide a difference. External media GETs rewrite sources.
        const alreadySaved = decision.kind === "conflict" && decision.local.trusted
          && !legacyLocalDraft
          && isJournalAlreadySavedOnServer({
            journal,
            project,
            projectId: resolvedProjectId,
            confirmed: tracker.confirmed,
          });
        if (decision.kind === "server" || alreadySaved) {
          trustedResumeDraftRef.current = null;
          applyDraft(serverCandidate.draft as V2Draft);
          if (alreadySaved) clearEditorProjectRecoveryJournal(storage, resolvedProjectId);
          else clearProjectRecoveryData(resolvedProjectId);
          lastPersistedUserMutationTokenRef.current = userDraftMutationTokenRef.current;
          if (resumedFromVideo) replaceResumeWithProjectId(resolvedProjectId);
          setRecoveryState({ status: "none" });
          setProjectReady(true);
          setProjectInitialization("ready");
          setSaveStatus("idle");
          return;
        }
        if (decision.kind === "resume-local") {
          const localCandidate = createRecoveryCandidate({
            projectId: resolvedProjectId,
            draft: decision.journal.draft,
            revision: decision.journal.baseRevision,
            updatedAt: decision.journal.editedAt,
            trusted: true,
          });
          if (!localCandidate) {
            setProjectReady(false);
            setProjectInitialization("error");
            setSaveStatus("error");
            setRecoveryState({ status: "load-error", message: "ข้อมูลกู้คืนไม่สมบูรณ์ กรุณาลองใหม่" });
            return;
          }
          trustedResumeDraftRef.current = localCandidate.draft as V2Draft;
          trustedResumeJournalRef.current = decision.journal;
          tracker.latestLocal = createEditorProjectAutosaveCandidate({
            projectId: resolvedProjectId,
            revision: tracker.confirmed.revision,
            draft: localCandidate.draft,
          });
          applyDraft(localCandidate.draft as V2Draft);
          lastPersistedUserMutationTokenRef.current = userDraftMutationTokenRef.current;
          if (resumedFromVideo) replaceResumeWithProjectId(resolvedProjectId);
          setRecoveryState({ status: "none" });
          setProjectReady(true);
          setProjectInitialization("ready");
          setSaveStatus("saving");
          setSaveRevision((value) => value + 1);
          return;
        }
        if (decision.kind === "conflict") {
          trustedResumeDraftRef.current = null;
          const localCandidate = createRecoveryCandidate({
            projectId: resolvedProjectId,
            draft: decision.local.draft,
            revision: journal?.baseRevision ?? null,
            updatedAt: decision.local.editedAt,
            trusted: decision.local.trusted,
          });
          setProjectReady(false);
          setProjectInitialization("ready");
          tracker.blocked = true;
          if (!localCandidate) {
            setProjectInitialization("error");
            setSaveStatus("error");
            setRecoveryState({ status: "load-error", message: "ข้อมูลกู้คืนไม่สมบูรณ์ กรุณาลองใหม่" });
            return;
          }
          if (resumedFromVideo) replaceResumeWithProjectId(resolvedProjectId);
          setRecoveryState({
            status: "conflict",
            local: localCandidate,
            server: serverCandidate,
            resolving: false,
            requiresServerRefresh: false,
            error: null,
          });
          return;
        }
        if (decision.kind === "locked-error") {
          setProjectReady(false);
          setProjectInitialization("error");
          setSaveStatus("error");
          setRecoveryState({
            status: "load-error",
            message: "ข้อมูลโปรเจกต์ยังไม่สอดคล้องกัน กรุณาลองใหม่",
          });
          return;
        }
      }

      const localDraft = urlProjectId && urlProjectId !== storedProjectId
        ? null
        : storedLocalDraft;
      const hasLocalDraft = localDraft !== null;
      if (hasLocalDraft) accountDraftDefaultsAllowedRef.current = false;

      await Promise.resolve();
      if (!isCurrentBootstrap()) return;
      const seedDraft = hasLocalDraft ? localDraft : buildDraft();
      if (!hasLocalDraft) {
        let accountDefault: LogoOverlayConfig | null;
        let accountVideoDefaults: AccountVideoDefaults;
        let account: MeData | null;
        try {
          [accountDefault, accountVideoDefaults, account] = await Promise.all([
            loadAccountLogoDefault(),
            loadAccountVideoDefaults(),
            fetchMe(),
          ]);
        } catch {
          if (!isCurrentBootstrap()) return;
          setProjectReady(false);
          setProjectInitialization("error");
          setSaveStatus("error");
          setRecoveryState({ status: "load-error", message: "โหลดค่าเริ่มต้นไม่สำเร็จ กรุณาลองใหม่" });
          return;
        }
        if (!isCurrentBootstrap()) return;
        seedDraft.voiceEngine = accountVideoDefaults.voiceEngine;
        seedDraft.geminiVoiceName = accountVideoDefaults.geminiVoiceName;
        seedDraft.voiceId = accountVideoDefaults.voiceId;
        seedDraft.avatarId = accountVideoDefaults.avatarId;
        const initialPreset = account?.recommendedAutoMixDefault === true
          ? "recommended"
          : DEFAULT_PROJECT.mixPreset;
        seedDraft.mixPreset = initialPreset;
        seedDraft.brollSource = presetBrollSource(initialPreset);
        seedDraft.autoMixProviders = [
          ...(PRESET_PROVIDERS[initialPreset] ?? DEFAULT_PROJECT.autoMixProviders),
        ];
        const inherited = logoOverlayForNewProject({ hasExistingDraft: false, accountDefault });
        if (inherited) seedDraft.logoOverlay = inherited;
      }
      const canonicalSeedDraft = canonicalizeDraftLogoOverlay(seedDraft);
      if (!isCurrentBootstrap()) return;
      applyDraft(canonicalSeedDraft);
      trustedResumeDraftRef.current = null;
      lastPersistedUserMutationTokenRef.current = userDraftMutationTokenRef.current;
      setProjectInitialization("creating-project");
      const id = await createServerProject(canonicalSeedDraft, {
        isCurrent: isCurrentBootstrap,
        signal: controller.signal,
      });
      if (!isCurrentBootstrap() || !id) return;
      try {
        storage?.setItem(projectIdStorageKeyRef.current, id);
        if (projectIdStorageKeyRef.current !== PROJECT_ID_KEY) storage?.removeItem(PROJECT_ID_KEY);
      } catch {}
    }
    void ensureServerProject();
    return () => {
      alive = false;
      controller.abort();
      if (bootstrapGenerationRef.current === generation) bootstrapGenerationRef.current += 1;
    };
    // Server project bootstrap should run once. Subsequent field autosaves are handled below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [createServerProject, bootstrapRetryRevision, invalidateAutosaveLineage, invalidateLocalChoiceRequest, setProjectInitialization]);

  const refreshConflictAfterAmbiguousWrite = useCallback(async (
    projectId: string,
    conflict: Extract<EditorProjectRecoveryState, { status: "conflict" }>,
    ownership: { signal?: AbortSignal; isCurrent?: () => boolean } = {},
  ) => {
    const stillResolvingThisConflict = ownership.isCurrent ?? (() => mountedRef.current
      && currentProjectIdRef.current === projectId
      && recoveryRef.current.status === "conflict"
      && recoveryRef.current.local === conflict.local);
    try {
      const response = await authenticatedFetch(`/api/editor-projects/${encodeURIComponent(projectId)}`, {
        cache: "no-store",
        signal: ownership.signal,
      });
      if (!stillResolvingThisConflict()) return;
      const payload = response.ok ? await response.json().catch(() => null) : null;
      if (!stillResolvingThisConflict()) return;
      const currentProject = payload?.project as Record<string, unknown> | null | undefined;
      const server = currentProject
        ? serverCandidateForProject(projectId, currentProject)
        : null;
      if (!stillResolvingThisConflict()) return;
      if (!response.ok || !server || server.revision === null) {
        setRecoveryState({
          status: "conflict",
          local: conflict.local,
          server: conflict.server,
          resolving: false,
          requiresServerRefresh: true,
          error: "ตรวจสอบเวอร์ชันล่าสุดไม่สำเร็จ กรุณาตรวจสอบอีกครั้ง",
        });
        return;
      }
      applyServerProjectMetadata(currentProject!);
      setRecoveryState({
        status: "conflict",
        local: conflict.local,
        server,
        resolving: false,
        requiresServerRefresh: false,
        error: "ตรวจสอบข้อมูลล่าสุดแล้ว กรุณาเลือกเวอร์ชันที่ต้องการอีกครั้ง",
      });
    } catch {
      if (!stillResolvingThisConflict()) return;
      setRecoveryState({
        status: "conflict",
        local: conflict.local,
        server: conflict.server,
        resolving: false,
        requiresServerRefresh: true,
        error: "ตรวจสอบเวอร์ชันล่าสุดไม่สำเร็จ กรุณาตรวจสอบอีกครั้ง",
      });
    }
  }, [setRecoveryState]);

  const chooseLocalProjectDraft = useCallback(async () => {
    const conflict = recoveryRef.current;
    const projectId = currentProjectIdRef.current;
    if (
      conflict.status !== "conflict"
      || conflict.resolving
      || conflict.requiresServerRefresh
      || !projectId
    ) return;
    const expected = conflict.server.revision;
    if (expected === null) {
      setRecoveryState({ ...conflict, error: "ไม่พบเลขเวอร์ชันบนระบบ กรุณาลองใหม่" });
      return;
    }
    invalidateLocalChoiceRequest();
    setRecoveryState({ ...conflict, resolving: "local", error: null });
    let revision: number;
    try {
      revision = editorProjectSaveQueue.reserveRevisionAbove(projectId, expected);
    } catch {
      setRecoveryState({
        ...conflict,
        resolving: false,
        error: "ไม่สามารถสร้างเลขเวอร์ชันใหม่ได้ กรุณาลองใหม่",
      });
      return;
    }
    const patchBody = buildLocalConflictPatchBody(conflict, revision);
    const choiceSnapshot = createEditorProjectAutosaveSnapshot({
      projectId,
      expectedDraftRevision: expected,
      revision,
      draft: patchBody.draft,
    });
    if (!choiceSnapshot) {
      setRecoveryState({
        ...conflict,
        resolving: false,
        error: "ข้อมูลฉบับที่เลือกไม่สมบูรณ์ กรุณาลองใหม่",
      });
      return;
    }
    const requestGeneration = localChoiceGenerationRef.current + 1;
    localChoiceGenerationRef.current = requestGeneration;
    const controller = new AbortController();
    localChoiceAbortControllerRef.current = controller;
    const stillCurrentChoice = () => mountedRef.current
      && currentProjectIdRef.current === projectId
      && localChoiceGenerationRef.current === requestGeneration
      && localChoiceAbortControllerRef.current === controller
      && !controller.signal.aborted
      && recoveryRef.current.status === "conflict"
      && recoveryRef.current.local === conflict.local
      && recoveryRef.current.server === conflict.server
      && recoveryRef.current.resolving === "local";
    try {
      const res = await authenticatedFetch(`/api/editor-projects/${encodeURIComponent(projectId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...patchBody,
          draft: choiceSnapshot.draft,
          draftRevision: choiceSnapshot.revision,
          expectedDraftRevision: choiceSnapshot.expectedDraftRevision,
        }),
        signal: controller.signal,
      });
      if (!stillCurrentChoice()) return;
      const payload = await res.json().catch(() => null);
      if (!stillCurrentChoice()) return;
      if (res.status === 422 && payload?.error === "brand_asset_unavailable") {
        setRecoveryState({
          ...conflict,
          resolving: false,
          error: "ไม่พบไฟล์โลโก้เดิม กรุณาอัปโหลดโลโก้ใหม่แล้วเลือกอีกครั้ง",
        });
        return;
      }
      if (res.status === 409) {
        const currentProject = payload?.project as Record<string, unknown> | null | undefined;
        const server = currentProject
          ? serverCandidateForProject(projectId, currentProject)
          : null;
        if (!stillCurrentChoice()) return;
        if (server && server.revision !== null) {
          applyServerProjectMetadata(currentProject!);
          setRecoveryState({
            status: "conflict",
            local: conflict.local,
            server: server,
            resolving: false,
            requiresServerRefresh: false,
            error: "ข้อมูลบนระบบมีการเปลี่ยนแปลง กรุณาเลือกอีกครั้ง",
          });
        } else {
          if (!stillCurrentChoice()) return;
          await refreshConflictAfterAmbiguousWrite(projectId, conflict, {
            signal: controller.signal,
            isCurrent: stillCurrentChoice,
          });
        }
        return;
      }
      const savedProject = payload?.project as Record<string, unknown> | null | undefined;
      const savedCandidate = res.ok && savedProject
        ? serverCandidateForProject(projectId, savedProject)
        : null;
      const savedAutosaveCandidate = res.ok && savedProject
        ? autosaveCandidateFromProject(projectId, savedProject)
        : null;
      const isExactAcknowledgement = savedCandidate
        && savedAutosaveCandidate
        && savedAutosaveCandidate.revision === choiceSnapshot.revision
        && savedAutosaveCandidate.fingerprint === choiceSnapshot.fingerprint;
      if (!isExactAcknowledgement) {
        if (!stillCurrentChoice()) return;
        await refreshConflictAfterAmbiguousWrite(projectId, conflict, {
          signal: controller.signal,
          isCurrent: stillCurrentChoice,
        });
        return;
      }
      if (!stillCurrentChoice()) return;
      accountDraftDefaultsAllowedRef.current = false;
      applyDraft(savedCandidate.draft as V2Draft);
      trustedResumeDraftRef.current = null;
      applyServerProjectMetadata(savedProject!);
      if (!initializeAutosaveLineage(projectId, savedCandidate)) {
        setRecoveryState({ ...conflict, resolving: false, error: "ข้อมูลโปรเจกต์ไม่สมบูรณ์ กรุณาลองใหม่" });
        return;
      }
      lastPersistedUserMutationTokenRef.current = userDraftMutationTokenRef.current;
      latestQueuedSaveRef.current = { projectId: null, revision: null };
      clearProjectRecoveryData(projectId);
      setProjectReady(true);
      setSaveStatus("saved");
      setRecoveryState({ status: "none" });
      if (localChoiceAbortControllerRef.current === controller) {
        localChoiceAbortControllerRef.current = null;
      }
    } catch {
      if (!stillCurrentChoice()) return;
      await refreshConflictAfterAmbiguousWrite(projectId, conflict, {
        signal: controller.signal,
        isCurrent: stillCurrentChoice,
      });
    }
  }, [initializeAutosaveLineage, invalidateLocalChoiceRequest, refreshConflictAfterAmbiguousWrite, setRecoveryState]);

  const chooseServerProjectDraft = useCallback(() => {
    const conflict = recoveryRef.current;
    const projectId = currentProjectIdRef.current;
    if (
      conflict.status !== "conflict"
      || conflict.resolving
      || conflict.requiresServerRefresh
      || !projectId
    ) return;
    invalidateLocalChoiceRequest();
    setRecoveryState({ ...conflict, resolving: "server", error: null });
    accountDraftDefaultsAllowedRef.current = false;
    applyDraft(conflict.server.draft as V2Draft);
    trustedResumeDraftRef.current = null;
    if (!initializeAutosaveLineage(projectId, conflict.server)) return;
    lastPersistedUserMutationTokenRef.current = userDraftMutationTokenRef.current;
    latestQueuedSaveRef.current = { projectId: null, revision: null };
    clearProjectRecoveryData(projectId);
    setServerDraftVersion((value) => value + 1);
    setProjectReady(true);
    setSaveStatus("idle");
    setRecoveryState({ status: "none" });
  }, [initializeAutosaveLineage, invalidateLocalChoiceRequest, setRecoveryState]);

  const retryConflictServerRefresh = useCallback(async () => {
    const conflict = recoveryRef.current;
    const projectId = currentProjectIdRef.current;
    if (
      conflict.status !== "conflict"
      || conflict.resolving
      || !conflict.requiresServerRefresh
      || !projectId
    ) return;
    invalidateLocalChoiceRequest();
    const requestGeneration = localChoiceGenerationRef.current + 1;
    localChoiceGenerationRef.current = requestGeneration;
    const controller = new AbortController();
    localChoiceAbortControllerRef.current = controller;
    const stillCurrentRefresh = () => mountedRef.current
      && currentProjectIdRef.current === projectId
      && localChoiceGenerationRef.current === requestGeneration
      && localChoiceAbortControllerRef.current === controller
      && !controller.signal.aborted
      && recoveryRef.current.status === "conflict"
      && recoveryRef.current.local === conflict.local
      && recoveryRef.current.server === conflict.server
      && recoveryRef.current.resolving === "refresh"
      && recoveryRef.current.requiresServerRefresh;
    setRecoveryState({ ...conflict, resolving: "refresh", error: null });
    await refreshConflictAfterAmbiguousWrite(projectId, conflict, {
      signal: controller.signal,
      isCurrent: stillCurrentRefresh,
    });
    if (localChoiceAbortControllerRef.current === controller) {
      localChoiceAbortControllerRef.current = null;
    }
  }, [invalidateLocalChoiceRequest, refreshConflictAfterAmbiguousWrite, setRecoveryState]);

  // ค่า default จริงของผู้ใช้ (เหมือน init ของ legacy editor) — ไม่ทับค่าที่ draft จำไว้
  useEffect(() => {
    let cancelled = false;
    authenticatedFetch("/api/user/video-settings")
      .then(r => (r.ok ? r.json() : null))
      .then(s => {
        if (cancelled || !s) return;
        if (s.tts38Beta === true) setTts38Beta(true);
        if (!accountDraftDefaultsAllowedRef.current) return;
        const hadDraft = hasHydratedDraftRef.current || Object.keys(draftRef.current).length > 0;
        if (!hadDraft) {
          if (s.heygenAvatarId) setAvatarIdRaw(s.heygenAvatarId);
          if (s.elevenlabsVoiceId) setVoiceIdRaw(s.elevenlabsVoiceId);
          setVoiceEngineRaw(visibleTtsProvider(s.ttsProvider));
          if (typeof s.geminiVoiceName === "string" && s.geminiVoiceName.trim()) {
            setGeminiVoiceNameRaw(resolveGeminiVoiceId(s.geminiVoiceName));
          }
        } else {
          // เติมเฉพาะช่องที่ draft ไม่มีค่า
          if (s.heygenAvatarId && !draftRef.current.avatarId) setAvatarIdRaw(s.heygenAvatarId);
          if (s.elevenlabsVoiceId && !draftRef.current.voiceId) setVoiceIdRaw(s.elevenlabsVoiceId);
        }
      }).catch(() => {});
    fetchClientJson<V2Usage>("/api/videos/usage").then(r => r.ok ? r.data : null).then(u => {
      if (!cancelled && u) setUsage(u);
    }).catch(() => {});
    const applyMe = (m: Awaited<ReturnType<typeof fetchMe>>) => {
      const accountId = typeof m?.id === "string" && m.id ? m.id : null;
      setAccountId(accountId);
      if (accountId) {
        const storage = browserStorage();
        projectIdStorageKeyRef.current = scopedProjectIdKey(accountId);
        try {
          storage?.setItem(PROJECT_ACCOUNT_KEY, accountId);
          if (projectReadyRef.current && currentProjectIdRef.current) {
            storage?.setItem(projectIdStorageKeyRef.current, currentProjectIdRef.current);
            storage?.removeItem(PROJECT_ID_KEY);
          }
        } catch {}
      }
      const admin = m?.role === "ADMIN";
      const internalTester = m?.internalAiTester === true;
      const heroBeta = m?.heroAiBeta === true;
      const heroImageEligible = m?.heroAiImageEligible === true;
      const trialEndMs = typeof m?.trialEndsAt === "string" ? Date.parse(m.trialEndsAt) : Number.NaN;
      const internalAdmin = admin && internalTester;
      setInternalAiTester(internalTester);
      setHeroAiBeta(heroBeta);
      setHeroAiImageEligible(heroImageEligible);
      setHeroAiImageAccess(m?.featureAccess?.heroAiImage ?? null);
      setBrandVisualAllowed(resolveBrandVisualClientAccess(m));
      setBrandLibraryAllowed(resolveBrandLibraryClientAccess(m));
      setBrandVisualCohort(m?.brandVisualCohort ?? "off");
      setBrandVisualRolloutBucket(typeof m?.brandVisualRolloutBucket === "number" ? m.brandVisualRolloutBucket : null);
      setStarterAiImageAllowance(m?.starterAiImageAllowance ?? null);
      setIsActiveTrial(Number.isFinite(trialEndMs) && trialEndMs > Date.now());
      // HERO-16: only a plan the server actually delivered may resolve the
      // entitlement. A response without one leaves the editor "unknown" and the
      // retry ladder below keeps asking, rather than pinning the session to FREE.
      const deliveredPlan = typeof m?.plan === "string" ? m.plan : null;
      if (deliveredPlan) {
        setPlan(deliveredPlan);
        setPlanResolved(true);
        setMeRetriesExhausted(false);
      }
      // Managed-kie: paid (PRO/BUSINESS) users un-gated for AI image sources when
      // the flags are on. Server (fetch-stock) is authoritative; this is UX only.
      const paid = !!m?.kiePaidUnlocked;
      const recommendedDefault = m?.recommendedAutoMixDefault === true;
      // `isAdmin` in the v2 editor controls private AI/AutoMix options, so an
      // administrator outside the internal tester group must remain locked too.
      setIsAdmin(internalAdmin);
      setIsPaidManagedKie(paid);
      setRecommendedAutoMixDefault(recommendedDefault);
      setManagedKieOn(!!m?.managedKieOn);
      setManagedStockKeyHint(m?.managedStock?.brollKeyHint === true);
      // Defensive fallback for a legacy blank draft. Fresh projects already receive
      // this product default before their POST in ensureServerProject; existing
      // project choices are protected by accountDraftDefaultsAllowedRef.
      if (!internalAdmin && accountDraftDefaultsAllowedRef.current) {
        const defaultPreset = recommendedDefault ? "recommended" : null;
        if (defaultPreset) {
          setMixPresetRaw(defaultPreset);
          setBrollSourceRaw(presetBrollSource(defaultPreset));
          const providers = PRESET_PROVIDERS[defaultPreset];
          if (providers) setAutoMixProvidersRaw(providers);
        }
      }
    };
    // HERO-16: `fetchMe` returns its cache (null on a cold load) whenever the
    // request fails, so one dropped /api/user/me used to leave the whole editor
    // on FREE defaults for the life of the tab. Ask again instead; each retry
    // forces past the module TTL so it is a real request, not the failed cache.
    const loadMe = (attempt: number) => {
      fetchMe(attempt > 0).then(m => {
        if (cancelled) return;
        if (!m) {
          if (attempt < ME_RETRY_DELAYS_MS.length) {
            meRetryTimerRef.current = setTimeout(
              () => loadMe(attempt + 1),
              ME_RETRY_DELAYS_MS[attempt],
            );
            return;
          }
          // HERO-17: the ladder is spent. Stop claiming an automatic retry is
          // coming — the panel switches to an honest message with a manual one.
          setMeRetriesExhausted(true);
          return;
        }
        applyMe(m);
      }).catch(() => {});
    };
    applyMeRef.current = applyMe;
    loadMe(0);
    return () => {
      cancelled = true;
      applyMeRef.current = null;
      if (meRetryTimerRef.current) {
        clearTimeout(meRetryTimerRef.current);
        meRetryTimerRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Persist draft (debounce 1s) — จำการตั้งค่าโปรเจกต์ข้ามเซสชัน.
  // Only an explicit public setter advances the user token. Programmatic hydration,
  // defaults, conflict choices, and reset therefore cannot create recovery provenance.
  useEffect(() => {
    if (!projectReady || !projectId) return;
    const hasUserMutation = userDraftMutationTokenRef.current
      > lastPersistedUserMutationTokenRef.current;
    const hasSaveRetry = saveRevision > lastHandledSaveRevisionRef.current;
    if (!hasUserMutation && !hasSaveRetry) return;
    const tracker = autosaveLineageRef.current;
    if (!tracker || tracker.projectId !== projectId || tracker.blocked) return;
    const stagedLocal = hasUserMutation
      && stagedUserDraftMutationTokenRef.current === userDraftMutationTokenRef.current
      && latestDraftRef.current?.projectId === projectId
      ? latestDraftRef.current
      : null;
    // Tried again, and nothing was changed since: word for word what went out before. Only so is it known again when
    // the server had taken it and the answer was lost.
    const sentBefore = keepsTrying && !hasUserMutation && latestDraftRef.current?.projectId === projectId
      && [...tracker.issued.values()].some(({ fingerprint }) => fingerprint === latestDraftRef.current?.fingerprint)
      ? latestDraftRef.current
      : null;
    const draft = stagedLocal?.draft
      ?? trustedResumeDraftRef.current
      ?? sentBefore?.draft
      ?? canonicalizeDraftLogoOverlay(buildDraft()) as V2Draft;
    const latestLocal = createEditorProjectAutosaveCandidate({
      projectId,
      revision: tracker.confirmed.revision,
      draft,
    });
    if (!latestLocal) {
      tracker.blocked = true;
      tracker.issued.clear();
      setProjectReady(false);
      setSaveStatus("error");
      setRecoveryState({
        status: "load-error",
        message: "ข้อมูลฉบับแก้ไขไม่สมบูรณ์ กรุณาลองโหลดโปรเจกต์อีกครั้ง",
      });
      return;
    }
    tracker.latestLocal = latestLocal;
    latestDraftRef.current = latestLocal;
    const generation = tracker.generation;
    if (hasSaveRetry) setSaveStatus("saving");
    const t = setTimeout(() => {
      const saveProjectId = projectId;
      if (!ownsAutosaveLineage(tracker, generation) || tracker.blocked) return;
      const capturedLatestLocal = latestDraftRef.current;
      if (!capturedLatestLocal || capturedLatestLocal !== latestLocal) return;
      if (userDraftMutationTokenRef.current > lastPersistedUserMutationTokenRef.current) {
        const journalBaseJobId = activeJobIdRef.current ?? activeJobId;
        const journalWritten = writeEditorProjectRecoveryJournal(browserStorage(), {
          version: 1,
          projectId: saveProjectId,
          ...(journalBaseJobId ? { baseJobId: journalBaseJobId } : {}),
          baseRevision: tracker.confirmed.revision,
          editedAt: new Date().toISOString(),
          draft: capturedLatestLocal.draft,
        });
        if (!journalWritten) clearEditorProjectRecoveryJournal(browserStorage(), saveProjectId);
        lastPersistedUserMutationTokenRef.current = userDraftMutationTokenRef.current;
      }
      lastHandledSaveRevisionRef.current = saveRevision;
      let attempt: EditorProjectAutosaveSnapshot | null = null;
      let resumedConflictJournal: EditorProjectRecoveryJournalV1 | null = null;
      const revision = editorProjectSaveQueue.enqueue({
        projectId: saveProjectId,
        save: async ({ revision: queuedRevision, signal }) => {
          if (
            signal.aborted
            || !ownsAutosaveLineage(tracker, generation)
            || tracker.blocked
          ) return { kind: "blocked" };
          const expectedDraftRevision = tracker.confirmed.revision;
          const snapshot = createEditorProjectAutosaveSnapshot({
            projectId: saveProjectId,
            expectedDraftRevision,
            revision: queuedRevision,
            draft: capturedLatestLocal.draft,
          });
          if (!snapshot) {
            materializeAutosaveConflict({
              tracker,
              generation,
              server: tracker.confirmed,
              requiresServerRefresh: true,
            });
            return { kind: "blocked" };
          }
          attempt = snapshot;
          tracker.issued.set(snapshot.revision, snapshot);
          const result = await saveEditorProjectDraft(snapshot, signal);
          if (
            signal.aborted
            || !ownsAutosaveLineage(tracker, generation)
            || tracker.blocked
          ) {
            return { kind: "blocked" };
          }
          if (result.kind === "saved") {
            acknowledgeAutosaveCandidate(tracker, result.candidate);
            applyServerProjectMetadata(result.project);
            return { kind: "saved" };
          }
          if (result.kind === "conflict") {
            // An earlier try may have got there without an answer. Then the other version is this page's own.
            const observation = decideEditorProjectAutosaveObservation({
              attempt: snapshot, confirmed: tracker.confirmed, issued: tracker.issued, observed: result.server,
            });
            if (keepsTrying && observation.kind !== "conflict") {
              if (trustedResumeJournalRef.current && observation.kind === "saved") {
                resumedConflictJournal = trustedResumeJournalRef.current;
              }
              return { kind: "ambiguous" };
            }
            if (trustedResumeJournalRef.current && observation.kind === "saved") {
              resumedConflictJournal = trustedResumeJournalRef.current;
              return { kind: "ambiguous" };
            }
            materializeAutosaveConflict({
              tracker,
              generation,
              server: result.server,
              requiresServerRefresh: false,
            });
            return { kind: "blocked" };
          }
          if (result.kind === "error") tracker.issued.delete(snapshot.revision);
          return result.kind === "ambiguous"
            ? { kind: "ambiguous" }
            : { kind: "error" };
        },
        reconcile: async ({ signal }) => {
          const currentAttempt = attempt;
          if (
            !currentAttempt
            || signal.aborted
            || !ownsAutosaveLineage(tracker, generation)
            || tracker.blocked
          ) return { kind: "blocked" };
          const observation = await loadAuthoritativeEditorProjectDraft(saveProjectId, signal);
          if (
            signal.aborted
            || !ownsAutosaveLineage(tracker, generation)
            || tracker.blocked
          ) {
            return { kind: "blocked" };
          }
          const observedProject = observation?.project;
          const observed = observation?.candidate;
          if (
            signal.aborted
            || !ownsAutosaveLineage(tracker, generation)
            || tracker.blocked
          ) return { kind: "blocked" };
          if (!observed || !observedProject) {
            if (keepsTrying) return { kind: "blocked" };
            materializeAutosaveConflict({
              tracker,
              generation,
              server: tracker.confirmed,
              requiresServerRefresh: true,
            });
            return { kind: "blocked" };
          }
          const decision = decideEditorProjectAutosaveObservation({
            attempt: currentAttempt,
            confirmed: tracker.confirmed,
            issued: tracker.issued,
            observed,
          });
          // "Retry": what is there is a version of this page (its number and its words). When it says what this try
          // says there is nothing left to write.
          if ((decision.kind === "saved"
            || (keepsTrying && decision.kind === "retry" && decision.confirmed.fingerprint === currentAttempt.fingerprint))
            && (!resumedConflictJournal || isJournalAlreadySavedOnServer({
              journal: resumedConflictJournal,
              project: observedProject,
              projectId: saveProjectId,
              confirmed: decision.confirmed,
            }))) {
            acknowledgeAutosaveCandidate(tracker, decision.confirmed);
            applyServerProjectMetadata(observedProject);
            return { kind: "saved" };
          }
          if (decision.kind === "conflict") {
            materializeAutosaveConflict({
              tracker,
              generation,
              server: decision.server,
              requiresServerRefresh: false,
            });
            return { kind: "blocked" };
          }
          if (resumedConflictJournal) {
            materializeAutosaveConflict({
              tracker,
              generation,
              server: observed,
              requiresServerRefresh: false,
            });
            return { kind: "blocked" };
          }
          acknowledgeAutosaveCandidate(tracker, decision.confirmed);
          const retrySnapshot = createEditorProjectAutosaveSnapshot({
            projectId: saveProjectId,
            expectedDraftRevision: decision.confirmed.revision,
            revision: currentAttempt.revision,
            draft: currentAttempt.draft,
          });
          if (!retrySnapshot) {
            materializeAutosaveConflict({
              tracker,
              generation,
              server: observed,
              requiresServerRefresh: true,
            });
            return { kind: "blocked" };
          }
          attempt = retrySnapshot;
          tracker.issued.set(retrySnapshot.revision, retrySnapshot);
          const retryResult = await saveEditorProjectDraft(retrySnapshot, signal);
          if (
            signal.aborted
            || !ownsAutosaveLineage(tracker, generation)
            || tracker.blocked
          ) {
            return { kind: "blocked" };
          }
          if (retryResult.kind === "saved") {
            acknowledgeAutosaveCandidate(tracker, retryResult.candidate);
            applyServerProjectMetadata(retryResult.project);
            return { kind: "saved" };
          }
          if (keepsTrying && retryResult.kind !== "conflict") return { kind: "blocked" };
          materializeAutosaveConflict({
            tracker,
            generation,
            server: retryResult.kind === "conflict" ? retryResult.server : observed,
            requiresServerRefresh: retryResult.kind !== "conflict",
          });
          return { kind: "blocked" };
        },
        onBlocked: () => {
          if (!tracker.blocked && !keepsTrying) {
            materializeAutosaveConflict({
              tracker,
              generation,
              server: tracker.confirmed,
              requiresServerRefresh: true,
            });
          }
        },
        isActive: () => ownsAutosaveLineage(tracker, generation),
        onStatus: (event) => {
          const { status } = event;
          setSaveStatus(status);
          const isLatestQueuedRevision = event.projectId === latestQueuedSaveRef.current.projectId
            && event.revision === latestQueuedSaveRef.current.revision;
          if (
            status === "saved"
            && isLatestQueuedRevision
            && projectDraftIsDurable(event.projectId)
          ) {
            settleProjectDraftFlushWaiters(event.projectId, true);
          } else if (status === "error" && isLatestQueuedRevision) {
            settleProjectDraftFlushWaiters(event.projectId, false);
          }
          if (
            isLatestSavedProjectRevision(event, latestQueuedSaveRef.current)
            && userDraftMutationTokenRef.current === lastPersistedUserMutationTokenRef.current
          ) {
            trustedResumeDraftRef.current = null;
            trustedResumeJournalRef.current = null;
            clearProjectRecoveryData(event.projectId);
          }
        },
      });
      latestQueuedSaveRef.current = { projectId: saveProjectId, revision };
    }, 1000);
    return () => { clearTimeout(t); };
  }, [mode, projectTitle, script, scriptTargetDurationSec, clipUrl, clipDurationSec, brollSource, voiceEngine, geminiVoiceName, geminiVoiceStyle, voiceId, omniVoiceId, musicTrack, musicTrackKind, bgmVolume, useAvatar, avatarId, avatarEngine,
      targetClipCount, avatarMode, avatarIntroSecs, avatarTailSecs, kieModel, autoMixProviders, mixPreset, brollRegionPreference, brollVisualStyle, logoOverlay, brandSubtitleDefault, layerVisibility, headlineHook, backgroundMusic, voiceVolume, ttsSpeedState, tightenState, punchZoomState, clipUrlsState, clipNamesState, presenterFitState, templateIdState, sfxModeState, brollTransitionState, motionThemeIdState, motionMascotState, styleCommunityWindowOverridesState, storyDirectorBriefState, storyBgVideosState, storyOverlaysState, storyVoiceModeState, storyModelTierState, storyMomentCaptionsState, dualTikTokExportState, autoExportAfterPreviewState, projectId, projectReady,
      activeJobId, acknowledgeAutosaveCandidate, keepsTrying, materializeAutosaveConflict, ownsAutosaveLineage, setRecoveryState, saveRevision]);

  // ข้อมูลอวตาร (ชื่อ + thumbnail) เมื่อมี avatarId — debounce กันยิง HeyGen ทุก keystroke
  useEffect(() => {
    if (!avatarId.trim()) { setAvatarInfo(null); return; }
    let alive = true;
    const t = setTimeout(() => {
      authenticatedFetch(`/api/heygen/avatar-info?avatarId=${encodeURIComponent(avatarId.trim())}`)
        .then(r => (r.ok ? r.json() : null))
        .then(d => { if (alive && d) setAvatarInfo({ name: d.name, previewUrl: d.previewImageUrl || d.previewUrl }); })
        .catch(() => { if (alive) setAvatarInfo(null); });
    }, 500);
    return () => { alive = false; clearTimeout(t); };
  }, [avatarId]);

  // รายชื่อเสียง ElevenLabs — โหลดครั้งเดียวเมื่อผู้ใช้เลือก engine นี้ (fail เงียบ = ใช้ช่อง ID เดิม)
  useEffect(() => {
    if (voiceEngine !== "elevenlabs" || elevenVoices !== null) return;
    let alive = true;
    authenticatedFetch("/api/elevenlabs/voices")
      .then(r => (r.ok ? r.json() : null))
      .then(d => { if (alive && Array.isArray(d?.voices)) setElevenVoices(d.voices); })
      .catch(() => {});
    return () => { alive = false; };
  }, [voiceEngine, elevenVoices]);

  useEffect(() => {
    if (!omniVoiceEnabled || voiceEngine !== "omnivoice" || omniVoices !== null) return;
    let alive = true;
    authenticatedFetch("/api/omnivoice/voices")
      .then(async (response) => response.ok ? response.json() : Promise.reject(new Error(`HTTP ${response.status}`)))
      .then((data) => { if (alive) setOmniVoices(Array.isArray(data) ? data : []); })
      .catch(() => { if (alive) setOmniVoices([]); });
    return () => { alive = false; };
  }, [omniVoiceEnabled, voiceEngine, omniVoices]);

  const retryOmniVoices = useCallback(() => setOmniVoices(null), []);
  const saveAccountVideoDefaults = useCallback(
    (patch: VideoAccountDefaultsPatch) => saveVideoAccountDefaults(patch),
    [],
  );

  return {
    projectTitle, setProjectTitle,
    mode, setMode, narrativeSourceKind, scriptTargetDurationSec, createTile,
    script, setScript,
    clipUrl, setClipUrl, clipUrls, setClipUrls, clipNames, setClipNames, presenterFit, setPresenterFit, clipDurationSec, setClipDurationSec,
    templateId: templateIdState ?? null, selectVideoTemplate, setTemplateId: setTemplateIdFromUser,
    sfxMode: sfxModeState, setSfxMode: setSfxModeFromUser,
    brollTransition: brollTransitionState, setBrollTransition: setBrollTransitionFromUser,
    motionThemeId: motionThemeIdState, setMotionThemeId: setMotionThemeIdFromUser,
    motionMascot: motionMascotState, setMotionMascot: setMotionMascotFromUser,
    storyDirectorBrief: storyDirectorBriefState ?? "", setStoryDirectorBrief: setStoryDirectorBriefFromUser,
    storyBgVideos: storyBgVideosState, setStoryBgVideos: setStoryBgVideosFromUser,
    storyOverlays: storyOverlaysState, setStoryOverlays: setStoryOverlaysFromUser,
    storyVoiceMode: (storyVoiceModeState ?? "real-moments") as StoryVoiceMode, setStoryVoiceMode: setStoryVoiceModeFromUser,
    storyModelTier: (storyModelTierState ?? "neon") as StoryDirectorModelTier, setStoryModelTier: setStoryModelTierFromUser,
    storyMomentCaptions: storyMomentCaptionsState, setStoryMomentCaptions: setStoryMomentCaptionsFromUser,
    dualTikTokExport: Boolean(dualTikTokExportState), setDualTikTokExport: setDualTikTokExportFromUser,
    autoExportAfterPreview: Boolean(autoExportAfterPreviewState), setAutoExportAfterPreview: setAutoExportAfterPreviewFromUser,
    brollSource, setBrollSource,
    voiceEngine, setVoiceEngine,
    geminiVoiceName, setGeminiVoiceName,
    geminiVoiceStyle, setGeminiVoiceStyle,
    tts38Beta,
    voiceId, setVoiceId,
    omniVoiceId, setOmniVoiceId,
    musicTrack, setMusicTrack: setMusicTrackStep2,
    musicTrackKind, setMusicTrackKind,
    bgmVolume, setBgmVolume: setBgmVolumeStep2,
    useAvatar, setUseAvatar,
    avatarId, setAvatarId, avatarEngine, setAvatarEngine,
    targetClipCount, setTargetClipCount,
    heroCountTouched, setHeroCountTouched,
    avatarMode, setAvatarMode,
    avatarIntroSecs, setAvatarIntroSecs,
    avatarTailSecs, setAvatarTailSecs,
    kieModel, setKieModel,
    autoMixProviders, setAutoMixProviders,
    brollRegionPreference, setBrollRegionPreference,
    brollVisualStyle, setBrollVisualStyle,
    logoOverlay, setLogoOverlay,
    brandSubtitleDefault, setBrandSubtitleDefault,
    layerVisibility, setLayerVisibility,
    headlineHook, setHeadlineHook,
    backgroundMusic, setBackgroundMusic,
    voiceVolume, setVoiceVolume,
    ttsSpeed, setTtsSpeed,
    tighten, setTighten,
    punchZoom, setPunchZoom,
    mixPreset, setMixPreset,
    usage, avatarInfo, elevenVoices, omniVoices, omniVoiceEnabled, retryOmniVoices, internalAiTester, heroAiBeta, heroAiImageEligible, heroAiImageAccess, brandVisualAllowed, brandLibraryAllowed, hasPersistedVisualPin, setHasPersistedVisualPin, hasAdmittedVisualPin, setHasAdmittedVisualPin, brandVisualCohort, brandVisualRolloutBucket, starterAiImageAllowance, isActiveTrial, isAdmin, isPaidManagedKie, recommendedAutoMixDefault, managedKieOn, managedStockKeyHint,
    plan, canUploadOwnMedia, canUseLogoOverlay: logoEligible, logoEntitlement, logoEntitlementStalled: meRetriesExhausted, logoEntitlementRetrying: meRetryPending, retryEntitlement, accountId, projectId, projectReady, projectInitialization, projectStatus, activeJobId, activeExportJobId, latestVideoId, previewMediaState, resetProject, completeArchivedProject,
    brandContentPreflightId, setBrandContentPreflightId,
    projectStylePack, setProjectStylePack,
    saveStatus, retryProjectSave,
    flushPendingProjectDraft, confirmedProjectRevision, takeBackInConflict,
    recovery, retryProjectBootstrap, chooseLocalProjectDraft, chooseServerProjectDraft, retryConflictServerRefresh, serverDraftVersion,
    canRunProjectOperation, saveAccountVideoDefaults,
    acceptAuthoritativeProjectSnapshot,
    appliedStyleSlug,
    appliedStyleVersion,
    appliedStyleSnapshot,
    styleCommunityWindowOverrides: styleCommunityWindowOverridesState,
    setStyleCommunityWindowOverrides: setStyleCommunityWindowOverridesFromUser,
    reloadProjectFromServer,
    noteActiveJobId,
  };
}

export type V2Project = ReturnType<typeof useV2Project>;
