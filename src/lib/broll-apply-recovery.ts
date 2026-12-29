import { isBrollTransition, type BrollTransition } from "./broll-window-style";

/** Browser journal for one unresolved, account-scoped B-roll VideoJob operation. */
export type PendingBrollApply = {
  version: 1;
  accountId: string;
  projectId: string;
  sourceJobId: string;
  idempotencyKey: string;
  jobId: string | null;
  draftEdits: [number, Record<string, unknown>][];
  windowEdits: Record<string, unknown>[];
  /** EP5 #11 staged project default; with one, the edit lists may be empty. */
  brollTransition?: BrollTransition;
  /** The Pending Edit Draft revision the first submit carried (null = none): a replay must be the
   *  same request, or the server refuses its key. "unsent" = nothing was submitted yet. Absent in
   *  journals written before this field existed. */
  expectedPendingRevision?: number | null | "unsent";
  /** Clip pages: the person asked for the file. Once these pictures are in, the export follows,
   *  also after a reload. */
  thenMakeFile?: true;
  /** The detailed editor: the server says no instead of taking a minute for it. */
  mustBeFree?: true;
};

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;
export type PendingBrollRead =
  | { kind: "empty" | "corrupt" | "unavailable" }
  | { kind: "found"; operation: PendingBrollApply };

const PREFIX = "editor-v2-broll-apply:";
export function brollApplyKey(accountId: string, projectId: string): string {
  return `${PREFIX}${accountId}:${projectId}`;
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function validEdits(value: unknown, allowEmpty = false): value is Record<string, unknown>[] {
  return Array.isArray(value) && (allowEmpty || value.length > 0) && value.length <= 1000
    && value.every((entry) => record(entry)
      && Number.isSafeInteger(entry.index) && (entry.index as number) >= 0
      && Object.entries(entry).every(([key, field]) => field === undefined || typeof field === "string"
        || typeof field === "boolean" || (typeof field === "number" && Number.isFinite(field))
        || (key === "motionTemplate" && record(field))));
}

function parse(value: unknown, accountId: string, projectId: string): PendingBrollApply | null {
  if (!record(value)) return null;
  if (value.brollTransition !== undefined && !isBrollTransition(value.brollTransition)) return null;
  const revision = value.expectedPendingRevision;
  if (revision !== undefined && revision !== null && revision !== "unsent"
    && !(Number.isSafeInteger(revision) && (revision as number) >= 0)) return null;
  if (value.thenMakeFile !== undefined && value.thenMakeFile !== true) return null;
  if (value.mustBeFree !== undefined && value.mustBeFree !== true) return null;
  const defaultOnly = value.brollTransition !== undefined;
  if (value.version !== 1 || value.accountId !== accountId
    || value.projectId !== projectId || typeof value.sourceJobId !== "string"
    || !value.sourceJobId || typeof value.idempotencyKey !== "string"
    || !/^editor-v2-broll-rerender-[a-f0-9-]{36}$/.test(value.idempotencyKey)
    || !(value.jobId === null || (typeof value.jobId === "string" && value.jobId.length > 0))
    || !validEdits(value.windowEdits, defaultOnly) || !Array.isArray(value.draftEdits)
    || !validEdits(value.draftEdits.map((entry: unknown) => {
      if (!Array.isArray(entry) || entry.length !== 2 || !record(entry[1])) return null;
      return { index: entry[0], ...entry[1] };
    }), defaultOnly)) return null;
  return value as PendingBrollApply;
}

export function readPendingBrollApply(
  storage: StorageLike | null, accountId: string, projectId: string,
): PendingBrollRead {
  if (!storage) return { kind: "unavailable" };
  try {
    const raw = storage.getItem(brollApplyKey(accountId, projectId));
    if (raw === null) return { kind: "empty" };
    const operation = parse(JSON.parse(raw), accountId, projectId);
    return operation ? { kind: "found", operation } : { kind: "corrupt" };
  } catch { return { kind: "unavailable" }; }
}

export function writePendingBrollApply(storage: StorageLike | null, operation: PendingBrollApply): boolean {
  if (!storage || !parse(operation, operation.accountId, operation.projectId)) return false;
  try {
    storage.setItem(brollApplyKey(operation.accountId, operation.projectId), JSON.stringify(operation));
    return true;
  } catch { return false; }
}

export function clearPendingBrollApply(
  storage: StorageLike | null, operation: Pick<PendingBrollApply, "accountId" | "projectId">,
): boolean {
  if (!storage) return false;
  try {
    storage.removeItem(brollApplyKey(operation.accountId, operation.projectId));
    return true;
  } catch { return false; }
}
