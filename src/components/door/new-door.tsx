import { TRIAL_DAYS_PUBLIC, TRIAL_MINUTES } from "@/lib/trial";
import type { DoorMode } from "./clerk-form";
import { DoorPage } from "./door-loader";
import { getFoundingSeats } from "./founding-seats";
import { studioLoginReturn } from "@/lib/studio-login-return";

/** The new sign-in or sign-up page with the numbers of the server. */
export async function NewDoor({ mode, preview = false, redirectUrl }: { mode: DoorMode; preview?: boolean; redirectUrl?: string | string[] }) {
  return <DoorPage mode={mode} seats={await getFoundingSeats()} trial={{ days: TRIAL_DAYS_PUBLIC, minutes: TRIAL_MINUTES }} preview={preview} returnTo={preview ? undefined : studioLoginReturn(redirectUrl)} />;
}
