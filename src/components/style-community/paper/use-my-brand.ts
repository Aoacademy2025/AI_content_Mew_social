"use client";

/** The person's own brand beside the styles: read it, and save the first one through the route of the brand page. */
import { useCallback, useEffect, useRef, useState } from "react";
import type { LibraryResponse } from "@/app/(dashboard)/brands/_components/types";
import type { BrandSetupRequest } from "@/lib/brand-setup";
import {
  clearBrandSetupReceipt,
  clearBrandSetupRequest,
  isBrandSetupResult,
  readBrandSetupRequest,
  writeBrandSetupReceipt,
  writeBrandSetupRequest,
} from "@/lib/brand-setup-client-state";
import { trackEvent } from "@/lib/client-telemetry";
import { fetchMe, resolveBrandLibraryClientAccess } from "@/lib/use-me";
import { firstBrandRequest } from "./brand-view";

const NOT_LOADED = "โหลดแบรนด์ไม่สำเร็จ ลองอีกครั้ง";
const NOT_SURE = "ยังยืนยันผลบันทึกไม่ได้ กดติดตามคำขอเดิมได้โดยไม่สร้างซ้ำ";
/** The server has decided: the request is over, and a new one may be sent. */
const FINAL = [400, 401, 403, 404, 409, 422];

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

type State =
  | { phase: "loading" }
  | { phase: "failed"; text: string }
  | { phase: "closed" }
  | { phase: "ready"; library: LibraryResponse };

export function useMyBrand() {
  const [state, setState] = useState<State>({ phase: "loading" });
  const [pending, setPending] = useState<BrandSetupRequest | null>(null);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState("");
  const [saved, setSaved] = useState("");
  const user = useRef("");
  const running = useRef(false);
  const started = useRef(false);
  const alive = useRef(true);

  const read = useCallback(async (): Promise<LibraryResponse> => {
    const response = await fetch("/api/brand-library", { cache: "no-store" });
    const value = await response.json().catch(() => null);
    if (!response.ok || !Array.isArray(value?.profiles)) {
      throw new Error(typeof value?.error === "string" && value.error ? value.error : NOT_LOADED);
    }
    return value as LibraryResponse;
  }, []);

  const load = useCallback(async () => {
    try {
      const me = await fetchMe();
      if (!me?.id) throw new Error(NOT_LOADED);
      user.current = me.id;
      if (!resolveBrandLibraryClientAccess(me)) {
        if (alive.current) setState({ phase: "closed" });
        return;
      }
      const library = await read();
      if (!alive.current) return;
      const store = storage();
      setPending(store ? readBrandSetupRequest(store, me.id) : null);
      setState({ phase: "ready", library });
    } catch (error) {
      if (alive.current) setState({ phase: "failed", text: error instanceof Error && error.message && !(error instanceof TypeError) ? error.message : NOT_LOADED });
    }
  }, [read]);

  useEffect(() => {
    alive.current = true;
    void load();
    return () => { alive.current = false; };
  }, [load]);

  function retry() {
    setProblem("");
    setState({ phase: "loading" });
    void load();
  }

  /** Sends the first brand, or the request that is still open: the same one again never makes a second brand. */
  async function save(name: string) {
    const store = storage();
    if (running.current || state.phase !== "ready") return;
    const operation = pending ?? firstBrandRequest(state.library, name, crypto.randomUUID());
    if (!store || !writeBrandSetupRequest(store, user.current, operation)) {
      setProblem("บันทึกคำขอในเบราว์เซอร์ไม่ได้ กรุณาเปิดการจัดเก็บข้อมูลก่อนลองอีกครั้ง เพื่อให้ติดตามผลได้หากการเชื่อมต่อขาด");
      return;
    }
    if (!started.current) {
      started.current = true;
      trackEvent("brand_setup_started", {
        path: "/styles",
        properties: { returning: state.library.profiles.length > 0, cohort: state.library.cohort ?? null },
      });
    }
    running.current = true;
    setPending(operation);
    setSaving(true);
    setProblem("");
    try {
      const response = await fetch("/api/brand-library/setup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(operation),
        signal: AbortSignal.timeout(45_000),
      }).catch(() => { throw new Error(NOT_SURE); });
      const result: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        if (FINAL.includes(response.status)) {
          clearBrandSetupRequest(store, user.current);
          setPending(null);
        }
        const answer = result as { error?: unknown } | null;
        throw new Error(typeof answer?.error === "string" && answer.error ? answer.error : NOT_SURE);
      }
      if (!isBrandSetupResult(result)) throw new Error(NOT_SURE);
      if (!writeBrandSetupReceipt(store, user.current, result)) {
        throw new Error("บันทึกสำเร็จแล้ว แต่เก็บทางไปต่อไม่ได้ กรุณาติดตามคำขอเดิม");
      }
      clearBrandSetupRequest(store, user.current);
      setPending(null);
      trackEvent("brand_setup_completed", {
        properties: { profileId: result.profileId, revisionId: result.revisionId, projectId: result.projectId },
      });
      try {
        const library = await read();
        clearBrandSetupReceipt(store, user.current);
        void fetchMe(true).catch(() => {});
        setState({ phase: "ready", library });
        setSaved(operation.payload?.name ?? name.trim());
      } catch {
        setState({ phase: "failed", text: "บันทึกแบรนด์แล้ว แต่โหลดคลังไม่สำเร็จ กรุณาลองโหลดคลังอีกครั้ง" });
      }
    } catch (error) {
      setProblem(error instanceof Error ? error.message : NOT_SURE);
    } finally {
      running.current = false;
      setSaving(false);
    }
  }

  return { state, retry, save, saving, problem, clearProblem: () => setProblem(""), saved, pending };
}
