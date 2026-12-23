/**
 * The waiting page in words (redesign step 3): the answer about a job goes in, everything the page says comes out.
 * Pure: no page, no network, no clock of its own.
 */
import { classifyFailure, failureViewCopy } from "@/app/(dashboard)/video-editor/_v2/failure-view";

/** What the page needs of `GET /api/videos/jobs/[id]`. */
export type WaitJob = {
  /** queued | processing | done | failed | canceled */
  status: string;
  currentStep: string | null;
  createdAt: string;
  startedAt: string | null;
  /** When it failed or was stopped; only then in the answer. */
  finishedAt?: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  errorProvider: string | null;
  /** Only for a failed or canceled job. */
  refunded?: boolean;
  refundPending?: boolean;
};

export type WaitInput = {
  now: number;
  online: boolean;
  /** The clip has an AI presenter. */
  presenter?: boolean;
  /** How long ago the clip failed. */
  failedForMs?: number;
  /** The person asked to stop it and the server said that it was too late. */
  tooLate?: boolean;
  /** The person asked to stop it and there was no answer. */
  stopFailed?: boolean;
  /** The person asked to stop it and the answer is on its way. */
  stopping?: boolean;
  /** Trying again could not be paid while the time of this clip was still on its way back. */
  returning?: boolean;
};

export type WaitState = "loading" | "queue" | "working" | "long" | "offline" | "failed" | "canceled" | "done" | "missing";
export type WaitAction = "retry" | "script" | "open" | "clips" | "another" | "cancel" | "reconnect";
/** `busy`: it was pressed and works on it, another press does nothing. */
type Pressable = { does: WaitAction; text: string; busy?: true };

export type WaitView = {
  state: WaitState;
  /** 1 to 4: where the clip is. 0 = it has not begun. */
  step: number;
  heading: string;
  /** The heading as it is drawn: one or two lines, each with its size. */
  rows: { text: string; k?: number }[];
  /** The title of the browser tab. */
  tab: string;
  /** For a screen reader. It changes with the state and the step, not with the time. */
  spoken: string;
  /** Under the heading. */
  note: { bold: string; rest: string } | null;
  /** The button beside the note. */
  aside: Pressable | null;
  /** What happens now. */
  strip: { text: string; time: string | null; usual: string | null; presenter: string | null } | null;
  steps: { text: string; is: "done" | "now" | "next" | "failed" }[];
  /** On a phone, where the list lies lower: which of the four it is. */
  count: string | null;
  main: Pressable | null;
  second: Pressable | null;
  links: Pressable[];
};

export const WAIT_STEPS = ["สร้างเสียงพากย์", "แบ่งฉากตามจังหวะเสียง", "หาภาพให้แต่ละฉาก", "ประกอบคลิป ใส่เพลงและซับ"] as const;
/** Said after the name of a step that is done, for a reader who does not see its mark. */
export const STEP_DONE = "เสร็จแล้ว";
/** Before the first step, and the four steps, when the clip failed there. */
const FAILED = [
  ["รับไฟล์ไม่สำเร็จ", "รับไฟล์"], ["ทำเสียงไม่สำเร็จ", "ทำเสียง"], ["แบ่งฉากไม่สำเร็จ", "แบ่งฉาก"],
  ["หาภาพไม่ครบ", "หาภาพ"], ["ประกอบคลิปไม่สำเร็จ", "ประกอบคลิป"],
] as const;
export const CANCEL_QUESTION = {
  ask: "หยุดทำคลิปนี้ไหม", tell: "ถ้าหยุดตอนนี้ ต้องเริ่มทำใหม่ตั้งแต่ต้น", keep: "ทำต่อ", stop: "หยุดเลย",
} as const;

const LONG_AFTER_MS = 10 * 60_000;
/** So long after a clip failed its time may still come back without a word about it. */
const REFUND_WATCH_MS = 2 * 60_000;
const SOON_MS = 5_000;
const LATER_MS = 30_000;

const LEAVE = { bold: "ปิดหน้านี้ได้เลย", rest: "คลิปจะไปรอที่คลิปของฉัน" };
const CLIPS: Pressable = { does: "clips", text: "คลิปของฉัน" };

function stepOf(job: WaitJob): number {
  // The step of a running clip may still say "import" for a moment: its file is there, so the first step has begun.
  if (job.currentStep === "import") return job.status === "failed" ? 0 : 1;
  if (!job.currentStep || job.currentStep === "tts") return 1;
  if (job.currentStep === "captions") return 2;
  return job.currentStep === "keywords" || job.currentStep === "stock" ? 3 : 4;
}

function timePassed(ms: number): string {
  const minutes = Math.floor(ms / 60_000);
  return minutes >= 1 ? `ผ่านไป ${minutes} นาที` : "เพิ่งเริ่ม";
}

/** The reason in the words of the editor. What they say about money that came back stays only when it did. */
function reasonOf(job: WaitJob): WaitView["note"] {
  const kind = classifyFailure(job);
  if (kind === "generic" && job.currentStep !== "import") return null;
  const { heading, body } = failureViewCopy(kind, job, false);
  const parts = body.split(" — ").filter((part) => job.refunded === true || !part.includes("คืน"));
  return { bold: heading, rest: parts.join(" ") };
}

/** How long ago it failed, by the server's clock. Without a time in the answer: as long as the page knows it. */
export function failedAgoMs(job: WaitJob, now: number, knownForMs: number): number {
  const at = Date.parse(job.finishedAt ?? "");
  return Number.isFinite(at) ? Math.max(0, now - at) : knownForMs;
}

/** The time of a failed clip is not back yet, and it still can come. */
export function isComingBack(job: WaitJob, failedForMs: number): boolean {
  if (job.refunded === true) return false;
  // Without a file nothing was made, and the reason says that nothing was taken: do not guess the opposite.
  return job.refundPending === true || (stepOf(job) > 0 && failedForMs < REFUND_WATCH_MS);
}

const COMING_BACK = "กำลังคืนเวลาให้";

/** These headings are one phrase over two lines: no space where the line ends. */
export const ONE_PHRASE: readonly WaitState[] = ["long", "canceled", "missing", "loading"];

type Draft = Omit<WaitView, "heading" | "tab" | "spoken" | "rows"> & { rows: (string | [string, number])[]; tab: string; say?: string | null };

function finish({ rows, tab, say, ...view }: Draft): WaitView {
  const drawn = rows.map((row) => typeof row === "string" ? { text: row } : { text: row[0], k: row[1] });
  const heading = drawn.map((row) => row.text).join(ONE_PHRASE.includes(view.state) ? "" : " ");
  return { ...view, rows: drawn, heading, tab: `${tab} | HERO AI Creator Studio`, spoken: [heading, say].filter(Boolean).join(" ") };
}

/** `null` = no answer yet; "missing" = the server does not know this job, or it is someone else's. */
export function waitView(job: WaitJob | "missing" | null, input: WaitInput): WaitView {
  const { now, online, presenter = false, failedForMs = 0, tooLate = false, stopFailed = false, stopping = false, returning = false } = input;
  const empty = { step: 0, note: null, aside: null, strip: null, steps: [], count: null, main: null, second: null, links: [] };
  const countOf = (step: number) => step ? `${step} จาก 4` : null;

  if (job === "missing") return finish({ ...empty, state: "missing", rows: ["ไม่พบ", "คลิปนี้"], tab: "ไม่พบคลิปนี้", second: CLIPS });
  const status = job?.status;

  if (job && status === "canceled") {
    return finish({
      ...empty, state: "canceled", rows: ["หยุดทำ", "คลิปนี้แล้ว"], tab: "หยุดทำคลิปนี้แล้ว",
      note: { bold: "สคริปต์ยังอยู่", rest: "" }, say: "สคริปต์ยังอยู่", main: { does: "script", text: "กลับไปที่สคริปต์" },
    });
  }
  if (job && status === "done") {
    return finish({
      ...empty, state: "done", step: 4, rows: ["คลิปเสร็จแล้ว"], tab: "คลิปเสร็จแล้ว",
      steps: WAIT_STEPS.map((text) => ({ text, is: "done" })), main: { does: "open", text: "ดูคลิป" },
    });
  }
  if (job && status === "failed") {
    const step = stepOf(job);
    const [heading, stopped] = FAILED[step];
    const coming = isComingBack(job, failedForMs);
    const time = job.refunded === true ? "เวลาที่ใช้คืนให้แล้ว" : coming ? COMING_BACK : null;
    const wait = returning && coming ? { bold: COMING_BACK, rest: "รอสักครู่แล้วลองอีกครั้ง" } : null;
    const note = wait ?? reasonOf(job);
    return finish({
      ...empty, state: "failed", step, rows: [[heading, step === 3 ? 1.08 : step === 4 ? .8 : 1], "ลองใหม่ได้เลย"], tab: "คลิปทำไม่สำเร็จ", note,
      strip: { text: `หยุดที่ขั้น${stopped}`, time, usual: null, presenter: null },
      // Without a file no step has run: there is no list to show.
      steps: step ? WAIT_STEPS.map((text, index) => ({ text, is: index + 1 < step ? "done" : index + 1 === step ? "failed" : "next" })) : [],
      count: countOf(step),
      say: [note?.bold, note?.rest, wait ? null : time].filter(Boolean).join(" "),
      main: { does: "retry", text: "ลองอีกครั้ง" }, second: { does: "script", text: "แก้สคริปต์" },
    });
  }

  const waiting = status === "queued";
  const file = waiting && job?.currentStep === "import";
  const step = !job || waiting ? 0 : stepOf(job);
  const steps: WaitView["steps"] = job
    ? WAIT_STEPS.map((text, index) => ({ text, is: index + 1 < step ? "done" : index + 1 === step ? "now" : "next" }))
    : [];
  const passedMs = job ? now - Date.parse((!waiting && job.startedAt) || job.createdAt) : 0;
  const strip = (text: string, more: string | null) => ({ text, time: timePassed(passedMs), usual: "ปกติใช้ 3 ถึง 6 นาที", presenter: more });

  if (!online) {
    return finish({
      ...empty, state: "offline", step, steps, count: countOf(step), aside: CLIPS, rows: ["เน็ตหลุด", ["คลิปยังทำอยู่", 1.1]], tab: "กำลังทำคลิป",
      note: { bold: LEAVE.bold, rest: "ฝั่งเราทำต่อให้ ต่อเน็ตแล้วอัปเดตเอง" }, say: "ฝั่งเราทำต่อให้ ต่อเน็ตแล้วอัปเดตเอง",
      strip: job ? strip(`ล่าสุด: ${step ? WAIT_STEPS[step - 1] : file ? "รับไฟล์คลิปของคุณ" : "อยู่ในคิว"}`, null) : null,
      links: [{ does: "reconnect", text: "ลองเชื่อมต่ออีกครั้ง" }],
    });
  }
  if (!job) return finish({ ...empty, state: "loading", rows: ["กำลังเช็ก", "คลิปนี้"], tab: "กำลังทำคลิป" });

  const usual = strip(
    file ? "กำลังรับไฟล์คลิปของคุณ" : waiting ? "อยู่ในคิว เริ่มเองเมื่อถึงลำดับ" : `กำลัง${WAIT_STEPS[step - 1]}`,
    presenter ? "คลิปที่มีพิธีกร AI ใช้ 15 ถึง 25 นาที" : null,
  );
  const note = tooLate
    ? { bold: "หยุดไม่ทันแล้ว", rest: "คลิปใกล้เสร็จแล้ว" }
    : stopFailed ? { bold: "ยังหยุดไม่ได้", rest: "คลิปยังทำอยู่ ลองกดอีกครั้ง" } : null;
  const cancel: Pressable = stopping ? { does: "cancel", text: "กำลังหยุด", busy: true } : { does: "cancel", text: "ยกเลิก" };
  const shared = {
    ...empty, step, steps, count: countOf(step), aside: CLIPS, strip: usual, tab: "กำลังทำคลิป",
    say: stopping ? cancel.text
      : [note ? `${note.bold} ${note.rest}` : null, usual.text, step ? `ขั้นที่ ${step} จาก 4` : null].filter(Boolean).join(" "),
    links: [{ does: "another" as const, text: "ทำอีกคลิปหนึ่ง" }, ...(tooLate ? [] : [cancel])],
  };
  if (waiting) return finish({ ...shared, state: "queue", rows: ["อยู่ในคิวแล้ว", ["ไปพักได้เลย", 1.12]], note: note ?? LEAVE });
  if (passedMs >= LONG_AFTER_MS) {
    return finish({
      ...shared, state: "long", rows: ["คลิปนี้นาน", ["กว่าปกติ", 1.2]],
      note: note ?? { bold: "ยังทำอยู่ ไม่ต้องรอหน้านี้", rest: LEAVE.rest },
    });
  }
  return finish({ ...shared, state: "working", rows: ["กำลังทำคลิป", ["ไปพักได้เลย", 1.2]], note: note ?? LEAVE });
}

/** When to ask about the job again; null = there is nothing more to learn. */
export function askAgainAfterMs(
  job: WaitJob | "missing" | null,
  page: { visible: boolean; failures: number; failedForMs: number },
): number | null {
  if (job === "missing" || job?.status === "done" || job?.status === "canceled") return null;
  if (job?.status === "failed" && (job.refunded === true || page.failedForMs >= REFUND_WATCH_MS)) return null;
  return page.visible && page.failures < 3 ? SOON_MS : LATER_MS;
}
