import "server-only";

import { clerkClient } from "@clerk/nextjs/server";
import { Prisma } from "@prisma/client";
import { execFile } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { lstat, open, unlink, type FileHandle } from "node:fs/promises";
import { resolve } from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import { templateStoreEnabled, isTemplateDetailPath, templateLaunchPrices } from "@/lib/ai-template-contract";
import {
  auditTemplate, qaAction, readyForRelease, releaseSchema, ReleaseConflict,
  releaseAssessment, sameRelease, teamReview, validTestTime, withPinnedFiles,
} from "@/lib/ai-template-qa.server";
import {
  serveTemplateFile, templateFileError, templateFilePath, TEMPLATE_FILE_LIMITS,
} from "@/lib/ai-template-storage.server";
import { templateAccount, templateSameOrigin, templateSession, type TemplateViewer } from "@/lib/ai-templates.server";
import { prisma } from "@/lib/prisma";

type Tx = Prisma.TransactionClient;
class AdminError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

const invalid = () => new AdminError(400, "ข้อมูลไม่ครบหรือรูปแบบไม่ถูกต้อง โปรดตรวจช่องที่กรอกและหลักฐานอีกครั้ง");
const denied = () => new AdminError(403, "เฉพาะผู้ดูแลระบบที่เข้าสู่ระบบแล้วเท่านั้น");
const tooLarge = () => new AdminError(413, "ข้อมูลเกินขนาดที่กำหนด ZIP ไม่เกิน 100 MiB และ MP4 ไม่เกิน 30 MiB");
const missing = () => new AdminError(404, "ไม่พบรายการหรือรุ่นที่เลือก");
const changed = () => new AdminError(409, "ข้อมูลหรือไฟล์เปลี่ยนไป กรุณาโหลดใหม่แล้วตรวจรุ่นและแฮชอีกครั้ง");

async function assertAdmin(tx: Tx, viewer: TemplateViewer) {
  if ((await templateAccount(tx, viewer))?.role !== "ADMIN") throw denied();
}

export async function templateAdmin() {
  const session = await templateSession();
  if (session.status !== 200) throw new AdminError(session.status, "กรุณาเข้าสู่ระบบด้วยบัญชีผู้ดูแล");
  await assertAdmin(prisma, session.viewer);
  return session.viewer;
}

// The upload URL is deliberately excluded from Next's buffering proxy. Pass
// headers alone to Clerk. Neither forwarded auth metadata nor the body is needed.
async function uploadAdmin(request: Request) {
  if (request.headers.has("x-heroai-act-as") || request.headers.has("x-heroai-service-secret")) throw denied();
  const headers = new Headers();
  for (const name of ["authorization", "cookie", "origin", "user-agent"]) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  const origin = request.headers.get("origin")!;
  const state = await (await clerkClient()).authenticateRequest(
    new Request(new URL(new URL(request.url).pathname, origin), { method: "POST", headers }),
    { acceptsToken: "session_token", authorizedParties: [origin] },
  );
  const auth = state.isAuthenticated && state.toAuth();
  if (!auth || !auth.userId || !auth.sessionId) throw new AdminError(401, "กรุณาเข้าสู่ระบบอีกครั้ง");
  const viewer = await prisma.user.findFirst({
    where: { clerkId: auth.userId, suspended: false, role: "ADMIN" }, select: { id: true },
  });
  if (!viewer) throw denied();
  return { id: viewer.id, clerkId: auth.userId };
}

function reply(status: number, body: unknown) {
  return Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

export async function adminRequest(
  request: Request, run: (actor: TemplateViewer) => Promise<unknown>, upload = false,
) {
  try {
    if (request.method !== "GET" && !templateSameOrigin(request)) throw denied();
    const actor = upload ? await uploadAdmin(request) : await templateAdmin();
    return reply(200, await run(actor));
  } catch (error) {
    if (error instanceof AdminError) return reply(error.status, { error: error.message });
    if (error instanceof ReleaseConflict) return reply(409, { error: changed().message });
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")
      return reply(409, { error: "ชื่อ URL หมายเลขชุด รุ่น หรือหลักฐานนี้มีอยู่แล้ว กรุณาตรวจรายการเดิม" });
    return reply(503, { error: "ตรวจข้อมูลหรือไฟล์ไม่ได้ กรุณาโหลดใหม่และตรวจสถานะก่อนลองอีกครั้ง" });
  }
}

export async function adminFile(request: Request, id: string, versionId: string, kind: "preview" | "zip") {
  try {
    const actor = await templateAdmin();
    return serveTemplateFile(request, kind, async () => {
      await assertAdmin(prisma, actor);
      return prisma.aiTemplateVersion.findFirst({ where: { id: versionId, templateId: id, withdrawnAt: null } });
    });
  } catch (error) { return templateFileError(error instanceof AdminError ? error.status : 503); }
}

const slot = z.number().int().min(1).max(10);
const text = z.string().trim().min(1).max(2400);
const fields = z.object({
  title: text.max(160), category: text.max(72), description: text, requirements: text,
  tools: text, externalCosts: text, price: z.number().int().min(0).max(2147483647),
}).strict();
const create = fields.extend({
  action: z.literal("create"), slug: z.string().refine(s => isTemplateDetailPath("/templates/" + s)),
  launchNumber: slot.nullable(),
});
const launch = z.object({
  action: z.literal("launch"), items: z.array(releaseSchema.extend({ launchNumber: slot })).length(10),
}).strict();
const commands = z.discriminatedUnion("action", [create, launch]);
const edits = z.discriminatedUnion("action", [
  fields.extend({ action: z.literal("edit") }), z.object({ action: z.literal("delist") }).strict(),
]);
const actions = z.union([
  qaAction, teamReview.extend({ action: z.literal("review") }),
  releaseSchema.extend({ action: z.literal("withdraw"), reason: text }),
  releaseSchema.extend({ action: z.literal("publish"), expectedPrice: fields.shape.price }),
]);

async function readJson<T extends z.ZodTypeAny>(request: Request, schema: T): Promise<z.output<T>> {
  if (!request.body || request.headers.get("content-type")?.split(";")[0] !== "application/json") throw invalid();
  let bytes = 0;
  const parts: Uint8Array[] = [];
  const reader = request.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if ((bytes += value.byteLength) > 65536) {
      await reader.cancel();
      throw invalid();
    }
    parts.push(value);
  }
  try { return schema.parse(JSON.parse(Buffer.concat(parts).toString("utf8"))); }
  catch { throw invalid(); }
}

function write<T>(actor: TemplateViewer, commit: (tx: Tx) => Promise<T>) {
  return prisma.$transaction(async tx => {
    await assertAdmin(tx, actor);
    return commit(tx);
  });
}

export async function createOrLaunch(request: Request, actor: TemplateViewer) {
  const input = await readJson(request, commands);
  if (input.action === "create") {
    const { action, ...data } = input;
    return write(actor, async tx => {
      if (data.launchNumber && await tx.aiTemplateLaunchItem.count()) throw changed();
      const { id } = await tx.aiTemplate.create({ data });
      await auditTemplate(tx, actor.id, action, id, null, data);
      return { id };
    });
  }

  if (!templateStoreEnabled) throw denied();
  if (new Set(input.items.map(i => i.launchNumber)).size !== 10) throw invalid();
  return withPinnedFiles(input.items, verify => write(actor, async tx => {
    if (await tx.aiTemplateLaunchItem.count() || await tx.aiTemplate.count({ where: { firstPublishedAt: { not: null } } }))
      throw changed();
    const now = new Date();
    for (const pin of input.items) {
      const version = await tx.aiTemplateVersion.findUnique({
        where: { id: pin.versionId }, include: { template: true, review: true, qaResults: true },
      });
      if (!version || version.template.launchNumber !== pin.launchNumber || version.publishedAt
        || version.template.price !== templateLaunchPrices[pin.launchNumber - 1]
        || !sameRelease(version, pin) || !readyForRelease(version, version.template.slug))
        throw new AdminError(409, "ยังเปิดชุดแรกไม่ได้ ตรวจราคา ไฟล์ ผลทบทวน และผลทดสอบทั้ง 40 รายการ");
      await verify(version);
      await tx.aiTemplateLaunchItem.create({ data: { ...pin, actorUserId: actor.id, createdAt: now } });
      await tx.aiTemplateVersion.update({ where: { id: version.id }, data: { publishedAt: now } });
      await tx.aiTemplate.update({ where: { id: version.templateId },
        data: { currentVersionId: version.id, isPublished: true, firstPublishedAt: now } });
      await auditTemplate(tx, actor.id, "launch", version.templateId, version.id, pin);
    }
    return { launched: 10 };
  }));
}

export async function editTemplate(request: Request, actor: TemplateViewer, id: string) {
  const input = await readJson(request, edits);
  return write(actor, async tx => {
    const before = await tx.aiTemplate.findUnique({ where: { id } });
    if (!before) throw missing();
    const { action, ...fields } = input;
    const data = action === "delist" ? { isPublished: false } : fields;
    await tx.aiTemplate.update({ where: { id }, data });
    await auditTemplate(tx, actor.id, action, id, before.currentVersionId, { previousPrice: before.price, ...data });
    return { id };
  });
}

export async function versionAction(request: Request, actor: TemplateViewer, id: string, versionId: string) {
  const input = await readJson(request, actions);
  if (input.action === "publish" && !templateStoreEnabled) throw denied();
  if (input.versionId !== versionId) throw invalid();
  const pins = input.action === "withdraw" ? [] : [input];
  return withPinnedFiles(pins, verify => write(actor, async tx => {
    const version = await tx.aiTemplateVersion.findFirst({
      where: { id: versionId, templateId: id }, include: { template: true, review: true, qaResults: true },
    });
    if (!version) throw missing();
    if (!sameRelease(version, input)) throw changed();
    const { template } = version;
    const now = new Date();
    if (input.action === "withdraw") {
      // Even a missing or corrupted file must still be withdrawable.
      await tx.aiTemplateVersion.update({ where: { id: versionId }, data: { withdrawnAt: now } });
      if (template.currentVersionId === versionId)
        await tx.aiTemplate.update({ where: { id }, data: { isPublished: false, currentVersionId: null } });
      await auditTemplate(tx, actor.id, "withdraw", id, versionId, { reason: input.reason });
    } else {
      await verify(version);
      if (input.action === "publish") {
        if (await tx.aiTemplateLaunchItem.count() !== 10 || template.price !== input.expectedPrice
          || !readyForRelease(version, template.slug))
          throw new AdminError(409, "ต้องเปิดชุดแรกครบ 10 แบบ ตรวจราคา และมีผลทบทวนกับผลทดสอบ 4 คู่ที่ตรงกับไฟล์");
        if (!version.publishedAt)
          await tx.aiTemplateVersion.update({ where: { id: versionId }, data: { publishedAt: now } });
        await tx.aiTemplate.update({ where: { id },
          data: { isPublished: true, firstPublishedAt: template.firstPublishedAt ?? now, currentVersionId: versionId } });
        const rollback = version.publishedAt && template.currentVersionId !== versionId;
        await auditTemplate(tx, actor.id, rollback ? "rollback" : "publish", id, versionId, input);
      } else {
        if (version.publishedAt) throw changed();
        if (input.action === "review") {
          if (version.createdAt > now) throw invalid();
          if (await tx.aiTemplateQaResult.findUnique({ where: { evidenceId: input.evidenceId } })) throw changed();
          const { action, ...data } = input;
          await tx.aiTemplateReview.create({ data: { ...data, reviewerId: actor.id, reviewedAt: now } });
          await auditTemplate(tx, actor.id, action, id, versionId, { evidenceId: data.evidenceId, decision: data.decision });
        } else {
          if (input.observations.skill !== "hero-" + template.slug
            || !validTestTime(version.createdAt, input.observations.testedAt, now)
            || await tx.aiTemplateReview.findUnique({ where: { evidenceId: input.evidenceId } })) throw invalid();
          const { action, observations, ...data } = input;
          await tx.aiTemplateQaResult.create({
            data: { ...data, observationsJson: JSON.stringify(observations), reviewerId: actor.id, reviewedAt: now },
          });
          await auditTemplate(tx, actor.id, action, id, versionId, { evidenceId: data.evidenceId, outcomes: observations.outcomes });
        }
      }
    }
    return { versionId };
  }));
}

async function newFile(kind: "zip" | "preview") {
  const key = randomBytes(32).toString("hex") + (kind === "zip" ? ".zip" : ".mp4");
  const path = await templateFilePath(key, kind);
  const handle = await open(path, "wx", 0o600);
  return { key, path, handle, hash: createHash("sha256") };
}

async function verifyIdentity(handle: FileHandle, path: string, size: number) {
  const info = await handle.stat({ bigint: true });
  const entry = await lstat(path, { bigint: true });
  if (info.nlink !== BigInt(1) || entry.dev !== info.dev || entry.ino !== info.ino
    || !entry.isFile() || Number(info.size) !== size) throw changed();
  return info.ctimeNs;
}

async function inspect(zip: string, mp4: string, slug: string, launchNumber: number | null) {
  try {
    const { stdout } = await promisify(execFile)("python3", [
      "-I", resolve("scripts/inspect-ai-template.py"), zip, mp4, slug, String(launchNumber ?? 0),
    ], { timeout: 35_000, killSignal: "SIGKILL", maxBuffer: 4096, env: { PATH: process.env.PATH, NODE_ENV: process.env.NODE_ENV } });
    const result = JSON.parse(stdout);
    if (result.slug !== slug || result.launchNumber !== launchNumber || typeof result.version !== "string")
      throw invalid();
    return result.version as string;
  } catch (error) {
    const failure = error as { code?: number; stderr?: string };
    if (failure.code === 2 && !failure.stderr)
      throw new AdminError(422, "ไฟล์ไม่ผ่านการตรวจ ตรวจ manifest, Skill, สิทธิ์ไฟล์ และ MP4 แนวตั้ง H.264 พร้อมเสียง AAC");
    throw new AdminError(503, "ตัวตรวจ ZIP หรือวิดีโอไม่พร้อม โปรดให้ทีมระบบตรวจ Python และ ffprobe แล้วลองอีกครั้ง");
  }
}

// A Blob([zip, mp4]) plus the ZIP boundary avoids multipart buffering. The
// boundary is untrusted. Enforce the cumulative cap on each read before writing.
export async function uploadVersion(request: Request, actor: TemplateViewer, id: string) {
  const boundary = request.headers.get("x-template-zip-bytes");
  const length = request.headers.get("content-length");
  if (!request.body || request.headers.get("content-type") !== "application/octet-stream"
    || request.headers.has("content-encoding") || !boundary || !/^[1-9]\d*$/.test(boundary)) throw invalid();
  const zipBytes = Number(boundary);
  const max = zipBytes + TEMPLATE_FILE_LIMITS.preview;
  if (zipBytes > TEMPLATE_FILE_LIMITS.zip || (length && Number(length) > max)) throw tooLarge();
  if (length && (!/^\d+$/.test(length) || Number(length) <= zipBytes)) throw invalid();
  let releaseNotes: string;
  try { releaseNotes = decodeURIComponent(request.headers.get("x-release-notes") ?? "").trim(); }
  catch { throw invalid(); }
  if (releaseNotes.length > 500) throw invalid();

  const template = await prisma.aiTemplate.findUnique({ where: { id } });
  if (!template) throw missing();
  const files: Awaited<ReturnType<typeof newFile>>[] = [];
  let saved = false;
  try {
    files.push(await newFile("zip"));
    files.push(await newFile("preview"));
    const [zip, preview] = files;
    const reader = request.body.getReader();
    let bytes = 0;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (bytes + value.byteLength > max) {
        void reader.cancel().catch(() => undefined);
        throw tooLarge();
      }
      const split = Math.max(0, zipBytes - bytes);
      for (const [file, chunk] of [[zip, value.subarray(0, split)], [preview, value.subarray(split)]] as const) {
        if (!chunk.byteLength) continue;
        file.hash.update(chunk);
        await file.handle.writeFile(chunk);
      }
      bytes += value.byteLength;
    }
    if (bytes <= zipBytes || (length && Number(length) !== bytes)) throw invalid();
    const previewBytes = bytes - zipBytes;
    await Promise.all(files.map(f => f.handle.sync()));
    const identities = () => Promise.all([
      verifyIdentity(zip.handle, zip.path, zipBytes), verifyIdentity(preview.handle, preview.path, previewBytes),
    ]);
    const before = await identities();
    const version = await inspect(zip.path, preview.path, template.slug, template.launchNumber);
    const zipSha256 = zip.hash.digest("hex");
    const previewSha256 = preview.hash.digest("hex");
    const result = await write(actor, async tx => {
      if (request.signal.aborted || (await identities()).some((time, i) => time !== before[i])) throw changed();
      const data = { templateId: id, version, releaseNotes, zipKey: zip.key, previewKey: preview.key,
        zipSha256, previewSha256, zipBytes, previewBytes };
      const { id: versionId } = await tx.aiTemplateVersion.create({ data });
      await auditTemplate(tx, actor.id, "upload", id, versionId, { version, zipSha256, previewSha256 });
      return { versionId, version, zipSha256, previewSha256 };
    });
    saved = true;
    return result;
  } finally {
    // Never unlink a replaced path or someone else's file after a collision.
    await Promise.all(files.map(async file => {
      try {
        if (!saved) {
          const info = await file.handle.stat({ bigint: true });
          const entry = await lstat(file.path, { bigint: true }).catch(() => null);
          if (entry && entry.dev === info.dev && entry.ino === info.ino) await unlink(file.path);
        }
      } finally { await file.handle.close(); }
    }));
  }
}

const zeros = () => ({ free: 0, paid: 0, granted: 0, purchased: 0, promotional: 0, credits: 0 });

export function adminOverview(actor: TemplateViewer) {
  return prisma.$transaction(async tx => {
    await assertAdmin(tx, actor);
    const launched = await tx.aiTemplateLaunchItem.count() === 10;
    const templates = await tx.aiTemplate.findMany({
      orderBy: [{ launchNumber: { sort: "asc", nulls: "last" } }, { title: "asc" }],
      include: { versions: { orderBy: { createdAt: "desc" }, include: { review: true, qaResults: true } },
        unlocks: { select: { price: true, fromGranted: true, fromPurchased: true, fromPromotional: true, createdAt: true } } },
    });
    const totals = { all: zeros(), first30: zeros() };
    const items = templates.map(({ versions, unlocks, ...template }) => {
      const stats = { all: zeros(), first30: zeros() };
      const first = template.firstPublishedAt?.getTime();
      for (const u of unlocks) {
        const age = first === undefined ? -1 : u.createdAt.getTime() - first;
        for (const row of [stats.all, totals.all, ...(age >= 0 && age < 30 * 86400000 ? [stats.first30, totals.first30] : [])]) {
          row[u.price === 0 ? "free" : "paid"]++;
          row.granted += u.fromGranted;
          row.purchased += u.fromPurchased;
          row.promotional += u.fromPromotional;
          row.credits += u.price;
        }
      }
      return { ...template, stats, versions: versions.map(v => ({
        versionId: v.id, version: v.version, releaseNotes: v.releaseNotes, zipSha256: v.zipSha256,
        previewSha256: v.previewSha256, withdrawn: !!v.withdrawnAt, published: !!v.publishedAt,
        createdAt: v.createdAt.toISOString(), ...releaseAssessment(v, template.slug),
      })) };
    });
    return { launched, totals, items };
  });
}
