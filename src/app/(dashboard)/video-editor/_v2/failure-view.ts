/**
 * Customer-facing failure copy for Editor v2.
 *
 * VideoJob.errorMessage is durable diagnostic evidence. It can contain provider
 * codes, HTTP details, or English intended for support logs, so this module must
 * never echo it to a customer. Classification may inspect exact, reviewed legacy
 * markers, but every visible sentence is owned here.
 */

export type FailureKind =
  | "heygen-quota"
  | "heygen-workspace-unavailable"
  | "heygen-unlimited-mode-unsupported"
  | "heygen-avatar-rejected"
  | "provider-key"
  | "provider-quota"
  | "plan-quota"
  | "ai-audio-quota"
  | "content-preflight"
  | "script-narrative-mismatch"
  | "hero-image-transient"
  | "insufficient-credits"
  | "rate-limited"
  | "generic";

export interface FailureJobLike {
  errorCode: string | null;
  errorMessage: string | null;
  errorProvider: string | null;
  currentStep?: string | null;
  reservationRefundPending?: boolean | null;
}

const HEYGEN_CREDIT_MARKER = /MOVIO_PAYMENT_INSUFFICIENT_CREDIT|INSUFFICIENT_CREDIT|Insufficient credit[^.]*api[^.]*credit|เครดิต HeyGen ไม่เพียงพอ/i;
const INSUFFICIENT_CREDITS_TEXT_MARKER = /เครดิตไม่พอสำหรับ Hero AI Image/;
const NARRATIVE_MISMATCH_MARKER = /ข้อมูลฉากไม่ตรงกับเนื้อหาที่เสียงพูดจริง/;
const HERO_IMAGE_TRANSIENT_CODES = new Set([
  "HERO_IMAGE_OUTPUT_FAILED",
  "HERO_IMAGE_TIMEOUT",
  "HERO_IMAGE_UNAVAILABLE",
  "HERO_IMAGE_FAILED",
  "HERO_IMAGE_ASSET_UNAVAILABLE",
]);
const HEYGEN_WORKSPACE_MARKER = /SPACE_ENCRYPTION_DISABLED/i;
const HEYGEN_UNLIMITED_MODE_REASON = "HEYGEN_UNLIMITED_MODE_UNSUPPORTED";
const HEYGEN_AVATAR_NOT_FOUND_REASON = "HEYGEN_AVATAR_NOT_FOUND";
const HEYGEN_AVATAR_NOT_FOUND_MARKER = /avatar look not found|avatar[^\n]{0,80}(?:not found|deleted)/i;

export function classifyFailure(job: FailureJobLike): FailureKind {
  if (
    job.errorProvider === "heygen"
    && (job.errorCode === "quota" || HEYGEN_CREDIT_MARKER.test(job.errorMessage ?? ""))
  ) return "heygen-quota";
  if (
    job.errorProvider === "heygen"
    && (job.errorCode === "SPACE_ENCRYPTION_DISABLED" || HEYGEN_WORKSPACE_MARKER.test(job.errorMessage ?? ""))
  ) return "heygen-workspace-unavailable";
  if (
    job.errorProvider === "heygen"
    && job.errorCode === HEYGEN_UNLIMITED_MODE_REASON
  ) return "heygen-unlimited-mode-unsupported";
  if (job.errorCode === "invalid_key") return "provider-key";
  if (job.errorCode === "quota") return "provider-quota";
  // HERO-18: a definitive HeyGen refusal that is neither key, credit, nor rate limit —
  // in practice the selected avatar is gone from the space behind the key (404 "avatar
  // look not found"). It reaches here as the taxonomy's `fatal`, and it must never fall
  // through to the generic avatar copy, which tells the customer to check their credits.
  if (
    job.errorProvider === "heygen"
    && (
      job.errorCode === HEYGEN_AVATAR_NOT_FOUND_REASON
      || (
        // HERO-204: a poll-stage refusal now carries HEYGEN_GENERATION_FAILED[:code], not `fatal`.
        (job.errorCode === "fatal" || (job.errorCode ?? "").startsWith("HEYGEN_GENERATION_FAILED"))
        && HEYGEN_AVATAR_NOT_FOUND_MARKER.test(job.errorMessage ?? "")
      )
    )
  ) return "heygen-avatar-rejected";
  // The Hero plan's OWN minute/clip quota, not a third party's. Reaches a failed job when
  // /api/videos/render refuses mid-pipeline (a concurrent render drained the window after
  // this job was accepted); pipelineFailureDetails carries the envelope's `code` through
  // to VideoJob.errorCode verbatim.
  if (job.errorCode === "quota_exceeded") return "plan-quota";
  // HERO-25: the managed AI-audio ceiling (TTS/transcribe spend), a DIFFERENT pool from
  // the render-minute/clip quota above. It must not share "plan-quota" copy, which talks
  // about render minutes/clips the customer already has nothing to do with here.
  if (job.errorCode === "QUOTA_AI_AUDIO") return "ai-audio-quota";
  if (
    job.errorCode === "CONTENT_PREFLIGHT_NARRATIVE_MISMATCH"
    || NARRATIVE_MISMATCH_MARKER.test(job.errorMessage ?? "")
  ) return "script-narrative-mismatch";
  if (job.errorCode?.startsWith("CONTENT_PREFLIGHT_")) return "content-preflight";
  if (HERO_IMAGE_TRANSIENT_CODES.has(job.errorCode ?? "")) return "hero-image-transient";
  if (
    job.errorCode === "INSUFFICIENT_CREDITS"
    || INSUFFICIENT_CREDITS_TEXT_MARKER.test(job.errorMessage ?? "")
  ) return "insufficient-credits";
  if (job.errorCode === "RATE_LIMITED") return "rate-limited";
  return "generic";
}

export interface FailureViewCopy {
  heading: string;
  body: string;
}

function providerName(provider: string | null): string {
  if (provider === "heygen") return "HeyGen";
  if (provider === "elevenlabs") return "ElevenLabs";
  if (provider === "omnivoice") return "Hero AI Voice";
  if (provider === "gemini") return "Gemini";
  return "ผู้ให้บริการที่เชื่อมต่อ";
}

function genericStepCopy(step: string | null | undefined, exportMode: boolean): FailureViewCopy {
  switch (step) {
    case "tts":
      return {
        heading: "สร้างเสียงพากย์ไม่สำเร็จ",
        body: "ระบบยังสร้างเสียงรอบนี้ไม่สำเร็จ — ลองใหม่อีกครั้ง หากใช้ API Key ส่วนตัว ให้ตรวจสอบ Key และโควต้าใน Settings",
      };
    case "captions":
      return {
        heading: "สร้างคำบรรยายไม่สำเร็จ",
        body: "ระบบยังจัดเวลาคำบรรยายรอบนี้ไม่สำเร็จ ข้อมูลโปรเจกต์ยังอยู่ — กลับไปลองเรนเดอร์ใหม่ได้",
      };
    case "keywords":
    case "stock":
      return {
        heading: "เตรียมภาพประกอบไม่สำเร็จ",
        body: "ระบบยังเตรียมภาพประกอบไม่ครบในรอบนี้ — กลับไปลองเรนเดอร์ใหม่ได้",
      };
    case "render":
      return {
        heading: "ประกอบวิดีโอไม่สำเร็จ",
        body: "ภาพ เสียง และการตั้งค่าของโปรเจกต์ยังอยู่ — กลับไปลองเรนเดอร์ใหม่ได้",
      };
    case "avatar":
      return {
        heading: "สร้าง Avatar ไม่สำเร็จ",
        body: "ขั้น Avatar ยังไม่สำเร็จ — ตรวจสอบ API Key, เครดิต และ Avatar ในบัญชี HeyGen หรือปิด Avatar แล้วลองใหม่",
      };
    case "composite":
      return {
        heading: "ประกอบ Avatar กับวิดีโอไม่สำเร็จ",
        body: "วิดีโอพื้นหลังยังอยู่ แต่ขั้นประกอบ Avatar ยังไม่สำเร็จ — กลับไปลองใหม่ได้",
      };
    case "import":
      // T14: an MCP clip job whose presenter clip import failed — it never reached a render.
      return {
        heading: "นำเข้าคลิปพิธีกรไม่สำเร็จ",
        body: "ระบบยังไม่ได้เริ่มสร้างวิดีโอ และไม่ได้ตัดโควต้าหรือเครดิต — แก้ไฟล์ตามรหัสข้อผิดพลาด (เช่น คลิปต้องเป็นแนวตั้ง และยาวไม่เกินเพดานแผน) แล้วสร้างใหม่อีกครั้ง",
      };
    case "burn":
    case "save":
      return {
        heading: "ส่งออกวิดีโอไม่สำเร็จ",
        body: "วิดีโอต้นฉบับและคำบรรยายยังอยู่ — กลับไปลองส่งออกใหม่ได้",
      };
    default:
      return {
        heading: exportMode ? "ส่งออกวิดีโอไม่สำเร็จ" : "สร้างวิดีโอไม่สำเร็จ",
        body: exportMode
          ? "โปรเจกต์และวิดีโอต้นฉบับยังอยู่ — กลับไปลองส่งออกใหม่ได้"
          : "โปรเจกต์ยังอยู่ครบ — กลับไปลองเรนเดอร์ใหม่ได้",
      };
  }
}

function cooldownMinutes(errorMessage: string | null): number | null {
  const seconds = Number(errorMessage?.match(/~\s*(\d+)\s*วินาที/i)?.[1]);
  return Number.isFinite(seconds) && seconds > 0 && seconds <= 86_400
    ? Math.max(1, Math.ceil(seconds / 60))
    : null;
}

/** Every returned sentence is reviewed product copy; diagnostic text stays in logs/admin. */
export function failureViewCopy(kind: FailureKind, job: FailureJobLike, exportMode: boolean): FailureViewCopy {
  if (kind === "heygen-quota") {
    return {
      heading: "เครดิต HeyGen ไม่เพียงพอ",
      body: "เครดิต API ของ HeyGen เป็นคนละส่วนกับเครดิต Hero งานนี้หยุดที่ขั้น Avatar และระบบคืนสิทธิ์เรนเดอร์ของ Hero แล้ว — เติมเครดิตในบัญชี HeyGen หรือปิด Avatar แล้วลองใหม่",
    };
  }
  if (kind === "heygen-avatar-rejected") {
    return {
      heading: "HeyGen ปฏิเสธ Avatar ที่เลือกไว้",
      body: "บัญชี HeyGen ที่เชื่อมอยู่ใช้ Avatar ตัวนี้ไม่ได้ — อาจถูกลบไปแล้ว หรืออยู่คนละบัญชีกับ API Key ที่ตั้งไว้ เลือก Avatar ใหม่ในหน้าตั้งค่า หรือปิด Avatar แล้วลองใหม่",
    };
  }
  if (kind === "heygen-workspace-unavailable") {
    return {
      heading: "เชื่อมต่อพื้นที่ทำงาน HeyGen ไม่สำเร็จ",
      body: "พื้นที่ทำงาน HeyGen ที่เชื่อมอยู่ยังไม่พร้อมสร้าง Avatar — ให้ผู้ดูแลบัญชีตรวจสอบการตั้งค่าพื้นที่ทำงาน หรือติดต่อ HeyGen แล้วลองใหม่ หรือปิด Avatar เพื่อสร้างวิดีโอต่อ",
    };
  }
  if (kind === "heygen-unlimited-mode-unsupported") {
    return {
      heading: "Avatar ที่เลือกใช้โหมด unlimited ไม่ได้",
      body: "Avatar ที่เลือกไม่รองรับโหมด unlimited ของ HeyGen — กรุณาเลือก Avatar หรือโหมดที่รองรับในบัญชี HeyGen หรือปิด Avatar เพื่อสร้างวิดีโอต่อ",
    };
  }
  if (kind === "provider-key") {
    const provider = providerName(job.errorProvider);
    return {
      heading: job.errorProvider === "heygen" ? "เชื่อมต่อ HeyGen ไม่สำเร็จ" : "เชื่อมต่อบริการภายนอกไม่สำเร็จ",
      body: `API Key ของ ${provider} ใช้ไม่ได้หรือหมดอายุ — ไปที่ Settings เพื่ออัปเดต Key แล้วลองใหม่`,
    };
  }
  if (kind === "provider-quota") {
    const provider = providerName(job.errorProvider);
    return {
      heading: job.currentStep === "tts" ? "โควต้าเสียงพากย์ไม่เพียงพอ" : `โควต้าของ ${provider} ไม่เพียงพอ`,
      body: `เติมโควต้าในบัญชี ${provider} แล้วลองใหม่ หรือเลือกตัวเลือกอื่นในหน้าตั้งค่า`,
    };
  }
  if (kind === "plan-quota") {
    return {
      heading: "โควต้าเรนเดอร์ของแพ็กเกจใช้ครบแล้ว",
      body: "รอบนี้ใช้โควต้าของแพ็กเกจครบแล้ว ระบบจึงหยุดงานไว้ก่อน โปรเจกต์ยังอยู่ครบ — อัปเกรดแพ็กเกจหรือเติมเครดิต แล้วกลับมาเรนเดอร์ใหม่ได้",
    };
  }
  if (kind === "ai-audio-quota") {
    return {
      heading: "โควต้าเสียง AI ใช้ครบแล้ว",
      body: "เสียง AI (สร้างเสียง/ถอดเสียง) ครบเพดานรอบนี้แล้ว โปรเจกต์ยังอยู่ครบ — อัปเกรดแพ็กเกจ เติมเครดิต Hero เพื่อสร้างเสียงต่อ หรือรอรอบถัดไป",
    };
  }
  if (kind === "content-preflight") {
    return {
      heading: "วิเคราะห์แนวภาพไม่สำเร็จ",
      body: "ระบบยังวิเคราะห์แนวภาพจากเนื้อหาของคลิปรอบนี้ไม่สำเร็จ โปรเจกต์และคลิปที่อัปโหลดยังอยู่ — กลับไปลองเรนเดอร์ใหม่ได้",
    };
  }
  if (kind === "script-narrative-mismatch") {
    return {
      heading: "สคริปต์ยังใช้เป็นบทพูดไม่ได้",
      body: "ข้อความที่วางมีตารางหรือรายละเอียดโปรดักชันปนอยู่ ระบบจึงจับคู่ฉากกับเสียงไม่สำเร็จ — วางเฉพาะประโยคที่ให้พากย์ แล้วลองใหม่",
    };
  }
  if (kind === "hero-image-transient") {
    return {
      heading: "ภาพ AI บางฉากสร้างไม่สำเร็จ",
      body: "ระบบหยุดงานรอบนี้ เครดิตภาพที่ไม่สำเร็จไม่ถูกคิด และเครดิตที่จองไว้ถูกคืนให้แล้ว — กลับไปลองเรนเดอร์ใหม่ได้",
    };
  }
  if (kind === "insufficient-credits") {
    return {
      heading: "เครดิต Hero ไม่พอสำหรับภาพ AI",
      body: "งานนี้ต้องใช้เครดิตมากกว่าที่มี ระบบยังไม่เริ่มสร้างภาพ — เติมเครดิตหรือลดจำนวนภาพแล้วลองใหม่",
    };
  }
  if (kind === "rate-limited") {
    const minutes = cooldownMinutes(job.errorMessage);
    return {
      heading: "สร้างภาพครบขีดจำกัดชั่วคราว",
      body: minutes
        ? `รออีกประมาณ ${minutes} นาที แล้วลองสร้างใหม่ได้`
        : "กรุณารอสักครู่แล้วลองใหม่",
    };
  }
  return genericStepCopy(job.currentStep, exportMode);
}
