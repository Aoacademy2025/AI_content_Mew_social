/**
 * The files (a clip as a download) this browser asked for on the clip pages, and which of them it handed over. A page
 * that is opened later hands over a file that got ready meanwhile, a reload never does it twice, and the slip in the
 * menu tells only about files that were asked for here.
 */
export type AskedFile = {
  /** The job that makes the file. */
  jobId: string;
  projectId: string;
  /** `handed`: the browser was given the file. Whether it is in the device nobody knows. */
  state: "asked" | "handed";
  /** When it got this state. */
  at: number;
};

const KEPT_MS = 24 * 60 * 60 * 1_000;
const keyOf = (accountId: string) => `studio-asked-files:${accountId}`;

function isAskedFile(value: unknown): value is AskedFile {
  const file = value as Partial<AskedFile> | null;
  return typeof file?.jobId === "string" && typeof file.projectId === "string" && typeof file.at === "number"
    && (file.state === "asked" || file.state === "handed");
}

/** The newest first. Empty while it is not known who is here, and when the browser keeps nothing. */
export function askedFiles(accountId: string | null): AskedFile[] {
  if (!accountId) return [];
  try {
    const kept: unknown = JSON.parse(window.localStorage.getItem(keyOf(accountId)) ?? "[]");
    return Array.isArray(kept) ? kept.filter(isAskedFile).filter(({ at }) => Math.abs(Date.now() - at) < KEPT_MS) : [];
  } catch {
    return [];
  }
}

function remember(accountId: string | null, { jobId, projectId }: Pick<AskedFile, "jobId" | "projectId">, state: AskedFile["state"]) {
  if (!accountId) return;
  const others = askedFiles(accountId).filter((file) => file.jobId !== jobId);
  try {
    window.localStorage.setItem(keyOf(accountId), JSON.stringify([{ jobId, projectId, state, at: Date.now() }, ...others]));
  } catch {
    // Storage full or denied: the page still hands over what it asked for itself.
  }
}

const wasHanded = (accountId: string | null, jobId: string) =>
  askedFiles(accountId).some((file) => file.jobId === jobId && file.state === "handed");

/** The file is on its way. One that was handed over stays so, also when a press is answered with the same file again. */
export function rememberAsked(accountId: string | null, file: Pick<AskedFile, "jobId" | "projectId">) {
  if (!wasHanded(accountId, file.jobId)) remember(accountId, file, "asked");
}

/**
 * Right before the browser is given the file by itself. False: it was already, by another tab or before a reload, so
 * the page must not do it again. A press on "ดาวน์โหลดอีกครั้ง" does not ask this.
 */
export function rememberHanded(accountId: string | null, file: Pick<AskedFile, "jobId" | "projectId">): boolean {
  if (wasHanded(accountId, file.jobId)) return false;
  remember(accountId, file, "handed");
  return true;
}
