"use client";

/** The tokens of the person, what a free account may still order, and which keys are missing. Both looks of the page use it. */
import { useEffect, useRef, useState } from "react";
import { computeKeyStatus, planKeySetupChecklist } from "@/lib/key-tiers";

export type TokenRow = { id: string; name: string | null; lastUsedAt: string | null; createdAt: string; expiresAt: string | null };
export type StarterTrialSummary = {
  eligible: boolean;
  isStarterTrialPlan: boolean;
  usedClips: number;
  limitClips: number;
  remainingClips: number;
  maxDurationSeconds: number;
  upgradeUrl: string;
};
export type SetupNote = { ok: boolean; text: string; missing: string[] };

/** `wanted`: asked just before the questions are sent. The old page stands for a moment under the new one, and must not ask too. */
export function useMcpAccess(allowed: boolean, wanted: () => boolean = () => true) {
  const [tokens, setTokens] = useState<TokenRow[]>([]);
  const [starterTrial, setStarterTrial] = useState<StarterTrialSummary | null>(null);
  const [loading, setLoading] = useState(true);
  /** The list did not come: then it is not known that there are no tokens. */
  const [failed, setFailed] = useState(false);
  const [creating, setCreating] = useState(false);
  // `creating` is only known to the next drawing: two presses in one moment would make two tokens.
  const making = useRef<ReturnType<typeof make> | null>(null);
  const [revoking, setRevoking] = useState<string | null>(null);
  const [managed, setManaged] = useState(false);
  const [managedStock, setManagedStock] = useState(false);
  const [keyStatus, setKeyStatus] = useState<{ gemini: boolean; pexels: boolean; pixabay: boolean } | null>(null);

  function load() {
    setLoading(true);
    fetch("/api/mcp-tokens")
      .then(async (r) => {
        const d = await r.json();
        setTokens(Array.isArray(d.tokens) ? d.tokens : []);
        if (d.starterTrial) setStarterTrial(d.starterTrial);
        setFailed(!r.ok);
      })
      .catch(() => setFailed(true))
      .finally(() => setLoading(false));
  }
  useEffect(() => { if (wanted()) load(); }, [allowed]);

  useEffect(() => {
    if (!wanted()) return;
    fetch("/api/user/api-keys/status", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (d?.managed) setManaged(true); if (d?.managedStock) setManagedStock(true); })
      .catch(() => {});
    fetch("/api/user/api-keys", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d) setKeyStatus({ gemini: !!d.geminiKey?.set, pexels: !!d.pexelsKey?.set, pixabay: !!d.pixabayKey?.set });
      })
      .catch(() => {});
  }, []);

  /** The token is in this answer and nowhere else: the server keeps only its hash. */
  function create(name: string) {
    return making.current ??= make(name).finally(() => { making.current = null; });
  }

  async function make(name: string): Promise<{ token: string } | { error: string }> {
    setCreating(true);
    try {
      const res = await fetch("/api/mcp-tokens", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      });
      const data = await res.json();
      if (!res.ok) return { error: data.error ?? "สร้าง token ไม่สำเร็จ" };
      load();
      return { token: data.token };
    } catch {
      return { error: "เกิดข้อผิดพลาด" };
    } finally {
      setCreating(false);
    }
  }

  async function revoke(id: string): Promise<{ ok: true } | { error: string }> {
    setRevoking(id);
    try {
      const res = await fetch(`/api/mcp-tokens/${id}`, { method: "DELETE" });
      if (!res.ok) return { error: "เพิกถอนไม่สำเร็จ" };
      setTokens((t) => t.filter((x) => x.id !== id));
      return { ok: true };
    } catch {
      return { error: "เกิดข้อผิดพลาด" };
    } finally {
      setRevoking(null);
    }
  }

  const setupNote: SetupNote | null = (() => {
    if (!keyStatus) return null;
    const status = computeKeyStatus({ gemini: keyStatus.gemini, pexels: keyStatus.pexels, pixabay: keyStatus.pixabay }, managed);
    const checklist = planKeySetupChecklist({ status, managedGemini: managed, managedStock });
    if (!checklist.render) {
      return { ok: true, missing: [], text: "ไม่ต้องตั้งคีย์ก็สั่งได้ ใส่ ElevenLabs / HeyGen ที่แท็บคีย์เชื่อมต่อเฉพาะถ้าจะใช้เสียงโคลนหรือพิธีกร AI" };
    }
    const missing: string[] = [];
    if (checklist.geminiRequired && !status.gemini) missing.push("Gemini key");
    if (checklist.stockRequired && !checklist.stockDone) missing.push("Pexels หรือ Pixabay key");
    return { ok: false, missing, text: `ยังขาด ${missing.join(" และ ")} — ตั้งที่แท็บคีย์เชื่อมต่อก่อนถึงจะสั่งสร้างวิดีโอได้` };
  })();

  return { tokens, starterTrial, loading, failed, creating, revoking, setupNote, load, create, revoke };
}
