import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";

dotenv.config({ path: process.env.RUNPOD_ENV_FILE || ".env", quiet: true });

const API_BASE = "https://rest.runpod.io/v1";
const SAFE_RUNPOD_ID = /^[A-Za-z0-9_-]{1,160}$/;
const IMMUTABLE_IMAGE_DIGEST_RE =
  /^[A-Za-z0-9.-]+(?::[0-9]+)?\/[A-Za-z0-9._/-]+@sha256:([0-9a-f]{64})$/;

export const SUBTITLE_ALIGN_WORKER_NAME = "heroai-subtitle-align-production-v1";
export const SUBTITLE_ALIGN_GPU_TYPE_IDS = [
  "NVIDIA RTX A4000",
  "NVIDIA RTX A4500",
  "NVIDIA RTX 4000 Ada Generation",
  "NVIDIA RTX 2000 Ada Generation",
  "NVIDIA L4",
  "NVIDIA GeForce RTX 3090",
  "NVIDIA A40",
] as const;

export type SubtitleAlignTemplatePayload = {
  imageName: string;
  name: string;
  category: "NVIDIA";
  containerDiskInGb: 15;
  containerRegistryAuthId?: string;
  dockerEntrypoint: string[];
  dockerStartCmd: string[];
  env: Record<string, string>;
  isPublic: false;
  isServerless: true;
  ports: string[];
  readme: string;
  volumeInGb: 0;
  volumeMountPath: "/workspace";
};

export type SubtitleAlignEndpointSpec = {
  name: typeof SUBTITLE_ALIGN_WORKER_NAME;
  computeType: "GPU";
  executionTimeoutMs: 60_000;
  flashboot: true;
  gpuCount: 1;
  gpuTypeIds: string[];
  idleTimeout: 5;
  minCudaVersion: "12.4";
  scalerType: "QUEUE_DELAY";
  scalerValue: 2;
  workersMax: 2;
  workersMin: 0;
};

type RunpodTemplateSummary = {
  id: string;
  name: string;
  imageName: string;
};

type RunpodEndpointSummary = {
  id: string;
  name: string;
  templateId: string;
  flashboot?: boolean;
  workersMin?: number;
  workersMax?: number;
  idleTimeout?: number;
  executionTimeoutMs?: number;
  scalerType?: string;
  scalerValue?: number;
  minCudaVersion?: string;
  gpuTypeIds?: string[];
};

export function isImmutableRunpodImageReference(image: string): boolean {
  return IMMUTABLE_IMAGE_DIGEST_RE.test(image.trim());
}

export function assertImmutableRunpodImageReference(image: string | undefined): string {
  const trimmed = (image ?? "").trim();
  if (!trimmed) {
    throw new Error(
      "RUNPOD_SUBTITLE_ALIGN_IMAGE is required on --apply and must be pinned to @sha256:<64-hex>",
    );
  }
  if (!isImmutableRunpodImageReference(trimmed)) {
    throw new Error(
      "RUNPOD_SUBTITLE_ALIGN_IMAGE must use an immutable @sha256:<64-hex> digest reference on --apply",
    );
  }
  return trimmed;
}

function sanitizePreviewImage(rawImage: string | undefined): string {
  const trimmed = (rawImage ?? "").trim();
  if (!trimmed) {
    return "ghcr.io/mewic/heroai-subtitle-align@sha256:<64-hex-digest>";
  }
  // Never echo accidental URL userinfo/tokens if malformed input was supplied.
  if (trimmed.includes("://")) {
    return "<redacted-invalid-image-reference>";
  }
  return trimmed;
}

export function buildSubtitleAlignWorkerSpec(args: {
  imageName: string;
  containerRegistryAuthId?: string;
}): {
  template: SubtitleAlignTemplatePayload;
  endpoint: SubtitleAlignEndpointSpec;
} {
  const authId = args.containerRegistryAuthId?.trim();
  return {
    template: {
      imageName: args.imageName,
      name: SUBTITLE_ALIGN_WORKER_NAME,
      category: "NVIDIA",
      containerDiskInGb: 15,
      ...(authId ? { containerRegistryAuthId: authId } : {}),
      dockerEntrypoint: [],
      dockerStartCmd: [],
      env: {
        RUNPOD_INIT_TIMEOUT: "300",
        RUNPOD_LOG_LEVEL: "INFO",
      },
      isPublic: false,
      isServerless: true,
      ports: [],
      readme:
        "Internal HERO AI Thai CTC subtitle forced-alignment worker (HERO-139/HERO-143). Scale-to-zero only.",
      volumeInGb: 0,
      volumeMountPath: "/workspace",
    },
    endpoint: {
      name: SUBTITLE_ALIGN_WORKER_NAME,
      computeType: "GPU",
      executionTimeoutMs: 60_000,
      flashboot: true,
      gpuCount: 1,
      gpuTypeIds: [...SUBTITLE_ALIGN_GPU_TYPE_IDS],
      idleTimeout: 5,
      minCudaVersion: "12.4",
      scalerType: "QUEUE_DELAY",
      scalerValue: 2,
      workersMax: 2,
      workersMin: 0,
    },
  };
}

function sameValues(actual: string[] | undefined, expected: readonly string[]): boolean {
  if (!Array.isArray(actual)) return false;
  const actualSet = new Set(actual);
  return actualSet.size === expected.length && expected.every((value) => actualSet.has(value));
}

async function runpodRequest<T>(args: {
  path: string;
  apiKey: string;
  init?: RequestInit;
  fetchImpl?: typeof fetch;
}): Promise<T> {
  const fetchFn = args.fetchImpl ?? fetch;
  const response = await fetchFn(`${API_BASE}${args.path}`, {
    ...args.init,
    headers: {
      Authorization: `Bearer ${args.apiKey}`,
      "Content-Type": "application/json",
      ...(args.init?.headers ?? {}),
    },
    signal: AbortSignal.timeout(30_000),
  });
  const source = await response.text();
  let body: unknown;
  try {
    body = source ? JSON.parse(source) : null;
  } catch {
    throw new Error(`RunPod ${args.path} returned non-JSON status ${response.status}`);
  }
  if (!response.ok) {
    const reason =
      body && typeof body === "object" && "error" in body
        ? String((body as { error?: unknown }).error)
        : `HTTP ${response.status}`;
    throw new Error(`RunPod ${args.path} failed: ${reason}`);
  }
  return body as T;
}

export async function runProvisionRunpodSubtitleAlign(options: {
  apply: boolean;
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
}) {
  const env = options.env ?? process.env;
  const rawApiKey = env.RUNPOD_API_KEY?.trim() ?? "";
  const rawImage = env.RUNPOD_SUBTITLE_ALIGN_IMAGE?.trim();
  const rawRegistryAuthId = env.RUNPOD_CONTAINER_REGISTRY_AUTH_ID?.trim();
  const rawEndpointId = env.RUNPOD_SUBTITLE_ALIGN_ENDPOINT_ID?.trim();

  if (rawEndpointId && !SAFE_RUNPOD_ID.test(rawEndpointId)) {
    throw new Error("RUNPOD_SUBTITLE_ALIGN_ENDPOINT_ID contains invalid characters");
  }
  if (rawRegistryAuthId && !SAFE_RUNPOD_ID.test(rawRegistryAuthId)) {
    throw new Error("RUNPOD_CONTAINER_REGISTRY_AUTH_ID contains invalid characters");
  }

  if (!options.apply) {
    const previewImage = sanitizePreviewImage(rawImage);
    const spec = buildSubtitleAlignWorkerSpec({ imageName: previewImage });
    return {
      mode: "dry-run" as const,
      warning:
        "No RunPod resources were created or modified. Re-run with --apply after pushing the immutable @sha256 image.",
      auth: {
        apiKeyConfigured: Boolean(rawApiKey),
        containerRegistryAuthConfigured: Boolean(rawRegistryAuthId),
      },
      targetEndpointId: rawEndpointId || null,
      imageImmutable: Boolean(rawImage && isImmutableRunpodImageReference(rawImage)),
      template: {
        name: spec.template.name,
        imageName: spec.template.imageName,
        category: spec.template.category,
        containerDiskInGb: spec.template.containerDiskInGb,
        isPublic: spec.template.isPublic,
        isServerless: spec.template.isServerless,
        volumeInGb: spec.template.volumeInGb,
        env: spec.template.env,
      },
      endpoint: spec.endpoint,
    };
  }

  const pinnedImage = assertImmutableRunpodImageReference(rawImage);
  if (!rawApiKey) {
    throw new Error("RUNPOD_API_KEY is required on --apply");
  }

  const digestMatch = IMMUTABLE_IMAGE_DIGEST_RE.exec(pinnedImage);
  const digestPrefix = digestMatch?.[1]?.slice(0, 12) ?? "immutable";
  const spec = buildSubtitleAlignWorkerSpec({
    imageName: pinnedImage,
    containerRegistryAuthId: rawRegistryAuthId,
  });

  const templates = await runpodRequest<RunpodTemplateSummary[]>({
    path: "/templates?includeEndpointBoundTemplates=true",
    apiKey: rawApiKey,
    fetchImpl: options.fetchImpl,
  });

  let template = templates.find((item) => item.imageName === pinnedImage && /subtitle-align/i.test(item.name))
    ?? templates.find((item) => item.name === spec.template.name);
  let templateReused = false;

  if (template && template.imageName === pinnedImage) {
    templateReused = true;
  } else if (template && !rawEndpointId) {
    throw new Error(
      `Template ${template.name} already exists with a different image; set RUNPOD_SUBTITLE_ALIGN_ENDPOINT_ID to roll an existing endpoint forward cleanly`,
    );
  } else {
    const templateName = template
      ? `${SUBTITLE_ALIGN_WORKER_NAME}-${digestPrefix}`
      : spec.template.name;
    template = await runpodRequest<RunpodTemplateSummary>({
      path: "/templates",
      apiKey: rawApiKey,
      fetchImpl: options.fetchImpl,
      init: {
        method: "POST",
        body: JSON.stringify({ ...spec.template, name: templateName }),
      },
    });
  }

  if (rawEndpointId) {
    const before = await runpodRequest<RunpodEndpointSummary>({
      path: `/endpoints/${encodeURIComponent(rawEndpointId)}`,
      apiKey: rawApiKey,
      fetchImpl: options.fetchImpl,
    });
    if (before.id !== rawEndpointId || !/subtitle-align/i.test(before.name)) {
      throw new Error("Refusing to mutate an unexpected RunPod endpoint");
    }

    const alreadyCompliant =
      before.templateId === template.id
      && before.workersMin === 0
      && before.workersMax === 2
      && before.flashboot === true
      && before.idleTimeout === 5
      && before.executionTimeoutMs === 60_000
      && before.scalerType === "QUEUE_DELAY"
      && before.scalerValue === 2
      && before.minCudaVersion === "12.4"
      && sameValues(before.gpuTypeIds, SUBTITLE_ALIGN_GPU_TYPE_IDS);

    if (!alreadyCompliant) {
      await runpodRequest<RunpodEndpointSummary>({
        path: `/endpoints/${encodeURIComponent(rawEndpointId)}`,
        apiKey: rawApiKey,
        fetchImpl: options.fetchImpl,
        init: {
          method: "PATCH",
          body: JSON.stringify({
            templateId: template.id,
            ...spec.endpoint,
          }),
        },
      });
    }

    const after = await runpodRequest<RunpodEndpointSummary>({
      path: `/endpoints/${encodeURIComponent(rawEndpointId)}`,
      apiKey: rawApiKey,
      fetchImpl: options.fetchImpl,
    });
    if (
      after.templateId !== template.id
      || after.workersMin !== 0
      || after.workersMax !== 2
      || after.flashboot !== true
      || !sameValues(after.gpuTypeIds, SUBTITLE_ALIGN_GPU_TYPE_IDS)
    ) {
      throw new Error("RunPod subtitle-align endpoint did not preserve the scale-to-zero contract");
    }

    return {
      mode: "apply" as const,
      action: alreadyCompliant && templateReused ? ("reused" as const) : ("updated" as const),
      templateId: template.id,
      endpointId: after.id,
      reused: alreadyCompliant && templateReused,
      endpoint: {
        name: after.name,
        workersMin: after.workersMin,
        workersMax: after.workersMax,
        flashboot: after.flashboot,
        idleTimeout: spec.endpoint.idleTimeout,
        executionTimeoutMs: spec.endpoint.executionTimeoutMs,
        scalerType: spec.endpoint.scalerType,
        scalerValue: spec.endpoint.scalerValue,
        minCudaVersion: spec.endpoint.minCudaVersion,
        containerDiskInGb: spec.template.containerDiskInGb,
        gpuTypeIds: after.gpuTypeIds,
      },
    };
  }

  const endpoints = await runpodRequest<RunpodEndpointSummary[]>({
    path: "/endpoints",
    apiKey: rawApiKey,
    fetchImpl: options.fetchImpl,
  });
  let endpoint = endpoints.find((item) => item.name === spec.endpoint.name);
  if (endpoint && endpoint.templateId !== template.id) {
    throw new Error(
      `Endpoint ${endpoint.name} already exists with a different template; pass RUNPOD_SUBTITLE_ALIGN_ENDPOINT_ID=${endpoint.id} to update explicitly`,
    );
  }
  const endpointReused = Boolean(endpoint);
  if (!endpoint) {
    endpoint = await runpodRequest<RunpodEndpointSummary>({
      path: "/endpoints",
      apiKey: rawApiKey,
      fetchImpl: options.fetchImpl,
      init: {
        method: "POST",
        body: JSON.stringify({
          templateId: template.id,
          ...spec.endpoint,
        }),
      },
    });
  }

  return {
    mode: "apply" as const,
    action: templateReused && endpointReused ? ("reused" as const) : ("created" as const),
    templateId: template.id,
    endpointId: endpoint.id,
    reused: templateReused && endpointReused,
    endpoint: spec.endpoint,
  };
}

async function main() {
  const apply = process.argv.includes("--apply");
  const summary = await runProvisionRunpodSubtitleAlign({ apply });
  console.log(JSON.stringify(summary, null, 2));
}

const isMainModule =
  Boolean(process.argv[1])
  && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMainModule) {
  main().catch((error) => {
    console.error(
      error instanceof Error ? error.message : "RunPod subtitle-align provisioning failed",
    );
    process.exit(1);
  });
}
