"use client";

/** The finished-clip page of the new look (`/clip/<projectId>`). The design is `done.html` of the approved set 1b. */
import { createFonts } from "@/components/create/create-font";
import { anuphan } from "@/components/layout/poster/poster-font";
import { cn } from "@/lib/utils";
import type { ClipPageProps } from "./clip-props";

const FRAME = cn("ve-no-padding pk", anuphan.variable, createFonts);

/** A clip on its way: also while the address decides which page it is, and before the hooks have anything. */
export function ClipOpening() {
  return (
    <div className={FRAME} data-clip-page="finished" data-clip-state="loading">
      <p role="status">กำลังเปิดคลิป</p>
    </div>
  );
}

/** An empty frame until task 4 draws it. */
export function ClipPage({ session }: ClipPageProps) {
  if (session.status === "loading") return <ClipOpening />;
  return (
    <div className={FRAME} data-clip-page="finished" data-clip-state={session.status}>
      <h1>{session.name}</h1>
    </div>
  );
}
