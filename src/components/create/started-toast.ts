/**
 * The clip of a page that was left has started: the person is told wherever they are in the app, and is not moved.
 * The toast stays until it is pressed or closed. It uses the toast host of the root layout.
 */
import type { useRouter } from "next/navigation";
import { toast } from "sonner";
import { anuphan } from "@/components/layout/poster/poster-font";
import { afterStart } from "./after-start";

type Clip = { jobId: string; projectId: string | null; notices: string[] };

/** The clips this tab has opened or told about: each one is told once. */
const known = new Set<string>();
const toastId = (jobId: string) => `create-started:${jobId}`;

/** A page opens this clip itself: nothing is left to tell. */
export function clipOpened(jobId: string) {
  known.add(jobId);
  toast.dismiss(toastId(jobId));
}

/** Somebody else has signed in: nothing about the clips of the last account stays. */
export function forgetStarted() {
  known.forEach((jobId) => toast.dismiss(toastId(jobId)));
  known.clear();
}

export function tellStarted(clip: Clip, router: Pick<ReturnType<typeof useRouter>, "push">, onSeen: () => void) {
  if (known.has(clip.jobId)) return;
  known.add(clip.jobId);
  clip.notices.forEach((notice) => toast(notice));
  // Both buttons are as large as a finger, and the words as large as those of the page. The host's own mark of the keyboard is black on black.
  const button = "!h-11 !px-3.5 !rounded-lg !text-base !font-semibold focus-visible:!outline-2 focus-visible:!outline-offset-2 focus-visible:!outline-white";
  toast("คลิปของคุณเริ่มทำแล้ว", {
    id: toastId(clip.jobId),
    duration: Infinity,
    // At the bottom it would cover "สร้างคลิป"; here it hangs just under the top bar.
    position: "top-center",
    // The host is outside the page, so the page's own font is set here: a computer's own font can be so wide that the words take two lines.
    className: anuphan.variable,
    style: { top: 48, padding: "8px 8px 8px 16px", fontSize: "16px", fontFamily: "var(--font-anuphan), sans-serif" },
    classNames: { cancelButton: `${button} !bg-transparent !text-inherit`, actionButton: `${button} !ml-0 !bg-white !text-black` },
    cancel: { label: "ปิด", onClick: () => {} },
    action: {
      label: "ดูคลิป",
      onClick: () => {
        onSeen();
        router.push(afterStart(clip));
      },
    },
  });
}
