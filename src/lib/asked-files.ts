/**
 * The files (a clip as a download) this browser asked for on the clip pages, and which of them it handed over. A page
 * that is opened later hands over a file that got ready meanwhile, a reload never does it twice, and the slip in the
 * menu tells only about files that were asked for here.
 *
 * `accountId` is Clerk's id everywhere here, as the menu knows the person. It is not the id of `/api/user/me`.
 * Clerk may say it a moment after the page is there: until then nobody is known, and what is noted waits for the name.
 */
export type AskedFile = {
  /** The job that makes the file. */
  jobId: string;
  projectId: string;
  /** `handed`: the browser was given the file. Whether it is in the device nobody knows. */
  state: "asked" | "handed";
  /** When it got this state. */
  at: number;
  /** Digest of what was on screen when a clip page ordered this file. Absent on older or other-surface orders. */
  fingerprint?: string;
};

/** Not known yet, or nobody. */
type Account = string | null | undefined;

const KEPT_MS = 24 * 60 * 60 * 1_000;
const FINGERPRINT = /^[a-f0-9]{16}$/;
/** Noted in this page load before it was known who is here, the newest first. */
let unsigned: AskedFile[] = [];
const keyOf = (accountId: string) => `studio-asked-files:${accountId}`;

function isAskedFile(value: unknown): value is AskedFile {
  const file = value as Partial<AskedFile> | null;
  return typeof file?.jobId === "string" && typeof file.projectId === "string" && typeof file.at === "number"
    && (file.state === "asked" || file.state === "handed")
    && (file.fingerprint === undefined || (typeof file.fingerprint === "string" && FINGERPRINT.test(file.fingerprint)));
}

/** The newest first. While it is not known who is here: what was noted meanwhile. Empty when the browser keeps nothing. */
export function askedFiles(accountId: Account): AskedFile[] {
  if (!accountId) return unsigned;
  const waiting = unsigned.reverse();
  unsigned = [];
  for (const file of waiting) if (file.state === "handed" || !wasHanded(accountId, file.jobId)) keep(accountId, file);
  try {
    const kept: unknown = JSON.parse(window.localStorage.getItem(keyOf(accountId)) ?? "[]");
    return Array.isArray(kept) ? kept.filter(isAskedFile).filter(({ at }) => Math.abs(Date.now() - at) < KEPT_MS) : [];
  } catch {
    return [];
  }
}

function keep(accountId: Account, file: AskedFile) {
  const files = [file, ...askedFiles(accountId).filter(({ jobId }) => jobId !== file.jobId)];
  if (!accountId) {
    unsigned = files;
    return;
  }
  try {
    window.localStorage.setItem(keyOf(accountId), JSON.stringify(files));
  } catch {
    // Storage full or denied: the page still hands over what it asked for itself.
  }
}

function wasHanded(accountId: Account, jobId: string): boolean {
  return askedFiles(accountId).some((file) => file.jobId === jobId && file.state === "handed");
}

/** The file is on its way. One that was handed over stays so, also when a press is answered with the same file again. */
export function rememberAsked(
  accountId: Account,
  { jobId, projectId, fingerprint }: Pick<AskedFile, "jobId" | "projectId" | "fingerprint">,
) {
  if (wasHanded(accountId, jobId)) return;
  const valid = typeof fingerprint === "string" && FINGERPRINT.test(fingerprint) ? fingerprint : undefined;
  keep(accountId, { jobId, projectId, state: "asked", at: Date.now(), ...(valid ? { fingerprint: valid } : {}) });
}

/**
 * Right before the browser is given the file by itself. False: it was already, by another tab or before a reload, so
 * the page must not do it again. A press on "ดาวน์โหลดอีกครั้ง" does not ask this.
 */
export function rememberHanded(accountId: Account, { jobId, projectId }: Pick<AskedFile, "jobId" | "projectId">): boolean {
  if (wasHanded(accountId, jobId)) return false;
  keep(accountId, { jobId, projectId, state: "handed", at: Date.now() });
  return true;
}
