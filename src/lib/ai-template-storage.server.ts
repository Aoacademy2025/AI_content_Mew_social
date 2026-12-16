import "server-only";

import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { lstat, open, realpath, type FileHandle } from "node:fs/promises";
import { isAbsolute, join, resolve, sep } from "node:path";
import type { AiTemplateVersion } from "@prisma/client";
import { parseHeroVoiceCanaryAudioRange as parseByteRange } from "@/lib/hero-voice-canary-range";
import { mediaWebStream } from "@/lib/media-storage-support";

export const TEMPLATE_FILE_LIMITS = { zip: 100 * 1024 ** 2, preview: 30 * 1024 ** 2 };
type Kind = keyof typeof TEMPLATE_FILE_LIMITS;

export async function templateStorageRoot(): Promise<string> {
  const dir = process.env.AI_TEMPLATE_STORAGE_DIR;
  if (!dir || !isAbsolute(dir)) throw new Error("Template storage is not configured");
  const root = await realpath(dir);
  const web = resolve("public");
  if (root !== resolve(dir) || root === web || root.startsWith(web + sep)
    || !(await lstat(root)).isDirectory()) throw new Error("Invalid template directory");
  return root;
}

export async function templateFilePath(key: string, kind: Kind) {
  const pattern = kind === "zip" ? /^[0-9a-f]{64}\.zip$/ : /^[0-9a-f]{64}\.mp4$/;
  if (!pattern.test(key)) throw new Error("Invalid template key");
  return join(await templateStorageRoot(), key);
}

// Check the named entry and the already-open descriptor. Do not follow a link
// or accept another file substituted between verification and the debit.
async function fileIdentity(handle: FileHandle, path: string, bytes: number) {
  const entry = await lstat(path, { bigint: true });
  const file = await handle.stat({ bigint: true });
  if (!entry.isFile() || !file.isFile() || entry.dev !== file.dev || entry.ino !== file.ino
    || file.nlink !== BigInt(1) || Number(file.size) !== bytes) throw new Error("Invalid template file");
  return file.ctimeNs;
}

// Hash outside SQLite's writer lock. The caller owns the verified descriptor
// and can stream it from offset zero, or recheck its identity before charging.
export async function openTemplateFile(version: AiTemplateVersion, kind: Kind) {
  const key = version[`${kind}Key`];
  const bytes = version[`${kind}Bytes`];
  const digest = version[`${kind}Sha256`];
  if (!Number.isSafeInteger(bytes) || bytes < 1 || bytes > TEMPLATE_FILE_LIMITS[kind]) {
    throw new Error("Invalid template size");
  }
  const path = await templateFilePath(key, kind);
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const identity = await fileIdentity(handle, path, bytes);
    const hash = createHash("sha256");
    const buffer = Buffer.allocUnsafe(Math.min(bytes, 128 * 1024));
    for (let offset = 0; offset < bytes;) {
      const { bytesRead } = await handle.read(buffer, 0, Math.min(buffer.length, bytes - offset), offset);
      if (!bytesRead) throw new Error("Incomplete template file");
      hash.update(buffer.subarray(0, bytesRead));
      offset += bytesRead;
    }
    if (hash.digest("hex") !== digest) throw new Error("Template checksum mismatch");
    async function assertReady(current: AiTemplateVersion) {
      if (current.id !== version.id || current[`${kind}Key`] !== key
        || current[`${kind}Bytes`] !== bytes || current[`${kind}Sha256`] !== digest
        || await fileIdentity(handle, path, bytes) !== identity) throw new Error("Template file changed");
    }
    await assertReady(version);
    return { handle, assertReady };
  } catch (error) {
    await handle.close();
    throw error;
  }
}

const privateHeaders = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
  "Cross-Origin-Resource-Policy": "same-origin",
};

export function templateFileError(status: number) {
  const message = status === 401 ? "กรุณาเข้าสู่ระบบอีกครั้ง"
    : "เปิดไฟล์ไม่ได้ กรุณากลับไปเลือกไฟล์อีกครั้ง หากยังพบปัญหา แจ้งทีมงานที่ https://support.mewsocial.com";
  return new Response(message, { status, headers: privateHeaders });
}

// Mandatory callback checks the caller's own access policy before opening and
// again after hashing. A withdrawal or a new current version can race a long read.
export async function serveTemplateFile(
  request: Request,
  kind: Kind,
  authorizedVersion: () => Promise<AiTemplateVersion | null>,
) {
  let handle: FileHandle | undefined;
  try {
    const version = await authorizedVersion();
    if (!version) return templateFileError(404);
    const file = await openTemplateFile(version, kind);
    handle = file.handle;
    const current = await authorizedVersion();
    if (!current || current.id !== version.id) return templateFileError(404);
    await file.assertReady(current);

    const size = version[`${kind}Bytes`];
    const preview = kind === "preview";
    const range = preview ? request.headers.get("range") : null;
    const bounds = parseByteRange(range, size);
    if (!bounds) return new Response(null, {
      status: 416, headers: { ...privateHeaders, "Content-Range": "bytes */" + size },
    });
    const [start, end] = bounds;
    const headers = new Headers(privateHeaders);
    headers.set("Content-Type", preview ? "video/mp4" : "application/zip");
    headers.set("Content-Length", String(end - start + 1));
    if (preview) {
      headers.set("Accept-Ranges", "bytes");
      if (range) headers.set("Content-Range", `bytes ${start}-${end}/${size}`);
    } else {
      headers.set("Content-Disposition", `attachment; filename="hero-template-${version.zipSha256.slice(0, 12)}.zip"`);
    }

    const init = { status: range ? 206 : 200, headers };
    if (request.method === "HEAD") return new Response(null, init);
    const stream = handle.createReadStream({ start, end, autoClose: true, signal: request.signal });
    const response = new Response(mediaWebStream(stream), init);
    handle = undefined; // The stream now closes the verified descriptor, including on cancel.
    return response;
  } catch {
    return templateFileError(503);
  } finally {
    await handle?.close();
  }
}
