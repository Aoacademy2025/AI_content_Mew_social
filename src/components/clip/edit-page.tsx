"use client";

/** The edit page of the new look (`/clip/<projectId>/edit`). The design is `edit.html` of the approved set 1b. */
import { createFonts } from "@/components/create/create-font";
import { anuphan } from "@/components/layout/poster/poster-font";
import { cn } from "@/lib/utils";
import type { EditPageProps } from "./clip-props";

const FRAME = cn("ve-no-padding pk", anuphan.variable, createFonts);

/** Before the hooks have anything. With rows, `EditPage` itself shows its loading state: they can be changed already. */
export function EditOpening() {
  return (
    <div className={FRAME} data-clip-page="edit" data-clip-state="loading">
      <p role="status">กำลังเปิดคลิป</p>
    </div>
  );
}

/** An empty frame until task 10 draws it. */
export function EditPage({ session }: EditPageProps) {
  if (session.status === "loading" && session.rows.length === 0) return <EditOpening />;
  return (
    <div className={FRAME} data-clip-page="edit" data-clip-state={session.status}>
      <h1>{session.name}</h1>
    </div>
  );
}
