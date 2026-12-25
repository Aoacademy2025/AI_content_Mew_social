"use client";

import { useState, useEffect, useRef } from "react";
import { toast } from "sonner";
import { Loader2, ExternalLink, ChevronDown, ChevronUp, Sparkles } from "lucide-react";
import type { ElevenLabsSpeechModel } from "@/lib/elevenlabs-model";
import { KEY_TIERS, computeKeyStatus, planKeySetupChecklist, type KeyId } from "@/lib/key-tiers";
import { ApiKeyField } from "@/components/onboarding/ApiKeyField";
import { fetchMe } from "@/lib/use-me";

interface ApiKeys {
  geminiKey?: string;
  heygenKey?: string;
  elevenlabsKey?: string;
  pexelsKey?: string;
  pixabayKey?: string;
  kieKey?: string;
  unsplashKey?: string;
  flickrKey?: string;
}
type KeyType = "gemini" | "heygen" | "elevenlabs" | "pexels" | "pixabay" | "kie" | "unsplash" | "flickr";
type TestResult = { ok: boolean; message: string } | null;
// GET /api/user/api-keys is write-only: it returns whether each key is set + last4,
// NEVER the raw key. `apiKeys` below is the editable buffer (only what the user types).
type KeyStatus = { set: boolean; last4: string | null };
type KeyStatusMap = Partial<Record<keyof ApiKeys, KeyStatus>>;

const EMPTY_RESULTS: Record<KeyType, TestResult> = { gemini: null, heygen: null, elevenlabs: null, pexels: null, pixabay: null, kie: null, unsplash: null, flickr: null };

/** Section label + "ใส่แล้วได้อะไร" one-liner, shared style for every outcome section below. */
function SectionIntro({ title, blurb }: { title: string; blurb: string }) {
  return (
    <div className="space-y-0.5">
      <div className="text-xs font-semibold uppercase tracking-wide text-violet-200">{title}</div>
      <p className="text-[11px] leading-relaxed" style={{ color: "var(--ui-text-muted)" }}>{blurb}</p>
    </div>
  );
}

/**
 * The keys of the account: which ones are set, what the person typed, and every request about them.
 * A key that is kept never comes back from the server; `apiKeys` holds only what was typed here. Both looks use it.
 */
export function useApiKeys() {
  const [loading, setLoading] = useState(false);
  const [apiKeys, setApiKeys] = useState<ApiKeys>({});
  const [saved, setSaved] = useState<KeyStatusMap>({});
  const [testingKey, setTestingKey] = useState<KeyType | null>(null);
  const [testResults, setTestResults] = useState<Record<KeyType, TestResult>>({ ...EMPTY_RESULTS });
  const [dirty, setDirty] = useState(false);
  const [stockOpen, setStockOpen] = useState(true);
  const [isAdmin, setIsAdmin] = useState(false);
  const [managed, setManaged] = useState(false);
  const [managedStock, setManagedStock] = useState(false);
  const [speechModel, setSpeechModel] = useState<ElevenLabsSpeechModel>("v3");
  const [speechLoaded, setSpeechLoaded] = useState(false);
  const [speechSaving, setSpeechSaving] = useState(false);
  // Told by the new look only.
  const [statusLoaded, setStatusLoaded] = useState(false);
  const [keysLoaded, setKeysLoaded] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    fetchApiKeys();
    // ช่อง adminOnly โชว์เฉพาะ ADMIN — user ทั่วไปไม่เห็น
    fetchMe().then(d => setIsAdmin(d?.role === "ADMIN")).catch(() => {});
    // managed mode: hide Gemini surfaces when server manages the key; managedStock
    // (#297, ADR 0025) collapses the "คลังวิดีโอของคุณเอง" section by default since
    // nobody needs it to create a video — fixes the false "จำเป็น" blocker (defect #1).
    fetch("/api/user/api-keys/status", { cache: "no-store" })
      .then(r => r.ok ? r.json() : null)
      .then(d => {
        if (d?.managed) setManaged(true);
        if (d?.managedStock) { setManagedStock(true); setStockOpen(false); }
      })
      .catch(() => {})
      .finally(() => setStatusLoaded(true));
    fetch("/api/user/video-settings", { cache: "no-store" })
      .then(r => r.ok ? r.json() : null)
      .then(d => { if (d?.elevenlabsModel === "v4") setSpeechModel("v4"); })
      .catch(() => {})
      .finally(() => setSpeechLoaded(true));
  }, []);

  // Sync ข้ามจุดที่ component นี้ถูกใช้ (popup ใน editor / หน้า Settings) —
  // กลับมาโฟกัสเมื่อไหร่ refetch ใหม่ ถ้าไม่มีการแก้ค้างอยู่ จะได้ไม่ทับของที่พิมพ์
  const dirtyRef = useRef(false);
  useEffect(() => { dirtyRef.current = dirty; }, [dirty]);
  useEffect(() => {
    const onFocus = () => { if (!dirtyRef.current) fetchApiKeys(); };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, []);

  // Fetch which keys are set (+ last4) — NOT the raw keys. Never writes into the
  // editable `apiKeys` buffer, so the actual secret never touches the input/DOM.
  async function fetchApiKeys() {
    try {
      const res = await fetch("/api/user/api-keys");
      if (res.ok) setSaved(await res.json() as KeyStatusMap);
      setLoadFailed(!res.ok);
    } catch { setLoadFailed(true); }
    setKeysLoaded(true);
  }

  // "Set" = already saved on the server OR the user has typed a new value locally.
  function isSet(key: keyof ApiKeys) {
    return !!saved[key]?.set || !!(apiKeys[key] && String(apiKeys[key]).length > 0);
  }

  async function chooseSpeechModel(next: ElevenLabsSpeechModel) {
    if (!speechLoaded || next === speechModel || speechSaving) return;
    const previous = speechModel;
    setSpeechModel(next);
    setSpeechSaving(true);
    try {
      const res = await fetch("/api/user/video-settings", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ elevenlabsModel: next }),
      });
      if (!res.ok) throw new Error("save failed");
      toast.success(next === "v4" ? "คลิปถัดไปใช้เสียงใหม่" : "คลิปถัดไปใช้เสียงเดิม");
    } catch {
      setSpeechModel(previous);
      toast.error("บันทึกโมเดลเสียงไม่สำเร็จ");
    } finally {
      setSpeechSaving(false);
    }
  }

  function updateKey(id: keyof ApiKeys, value: string) {
    setApiKeys(prev => ({ ...prev, [id]: value }));
    setDirty(true);
    const def = KEY_TIERS.find(k => k.apiKeysField === id);
    if (def) setTestResults(prev => ({ ...prev, [def.testKeyType as KeyType]: null }));
  }

  /**
   * Nothing is typed for this key any more. Used by the new look only: an empty text would be sent, and the server reads
   * that as "delete this key".
   */
  function forgetKey(id: keyof ApiKeys) {
    const rest = { ...apiKeys };
    delete rest[id];
    setApiKeys(rest);
    setDirty(Object.keys(rest).length > 0);
  }

  async function handleTestKey(keyType: KeyType) {
    setTestingKey(keyType);
    setTestResults(prev => ({ ...prev, [keyType]: null }));
    try {
      // Save the current value for this key first so the test always reflects what's in the input
      const def = KEY_TIERS.find((k) => k.testKeyType === keyType);
      if (def) {
        const putRes = await fetch("/api/user/api-keys", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ [def.apiKeysField]: apiKeys[def.apiKeysField] ?? "" }) });
        if (!putRes.ok) { setTestResults((prev) => ({ ...prev, [keyType]: { ok: false, message: "บันทึก key ไม่สำเร็จ ลองใหม่อีกครั้ง" } })); setTestingKey(null); return; }
      }
      const res = await fetch("/api/user/test-key", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ keyType }) });
      const result = await res.json();
      setTestResults(prev => ({ ...prev, [keyType]: result }));
    } catch { setTestResults(prev => ({ ...prev, [keyType]: { ok: false, message: "เชื่อมต่อไม่สำเร็จ" } })); }
    finally { setTestingKey(null); }
  }

  async function handleDelete(id: keyof ApiKeys) {
    setApiKeys(prev => { const next = { ...prev }; delete next[id]; return next; });
    try {
      // Only clear this one field — never resend the (empty) buffer, which would blank other keys.
      const res = await fetch("/api/user/api-keys", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ [id]: "" }) });
      if (!res.ok) throw new Error();
      setSaved(prev => ({ ...prev, [id]: { set: false, last4: null } }));
      toast.success("ลบ API Key แล้ว");
      const def = KEY_TIERS.find(k => k.apiKeysField === id);
      if (def) setTestResults(prev => ({ ...prev, [def.testKeyType as KeyType]: null }));
    } catch { toast.error("ลบ key ไม่สำเร็จ"); }
  }

  async function handleSave() {
    setLoading(true);
    try {
      // apiKeys holds only what the user typed → PUT touches only those fields.
      const res = await fetch("/api/user/api-keys", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(apiKeys) });
      if (!res.ok) throw new Error();
      toast.success("บันทึก API Keys แล้ว");
      setDirty(false);
      setTestResults({ ...EMPTY_RESULTS });
      setApiKeys({});          // clear inputs — saved keys are never re-loaded into the DOM
      await fetchApiKeys();    // refresh "set"/last4 status
    } catch { toast.error("บันทึกไม่สำเร็จ"); }
    finally { setLoading(false); }
  }

  function handleDiscard() {
    setApiKeys({});
    fetchApiKeys();
    setDirty(false);
    setTestResults({ ...EMPTY_RESULTS });
  }

  return {
    loading, apiKeys, saved, testingKey, testResults, dirty, stockOpen, setStockOpen, isAdmin, managed, managedStock,
    speechModel, speechLoaded, speechSaving, loaded: statusLoaded && keysLoaded, loadFailed,
    fetchApiKeys, isSet, chooseSpeechModel, updateKey, forgetKey, handleTestKey, handleDelete, handleSave, handleDiscard,
  };
}

export function ApiKeySettings() {
  const {
    loading, apiKeys, testingKey, testResults, dirty, stockOpen, setStockOpen, isAdmin, managed, managedStock,
    speechModel, speechLoaded, speechSaving,
    isSet, chooseSpeechModel, updateKey, handleTestKey, handleDelete, handleSave, handleDiscard,
  } = useApiKeys();
  const [geminiGuideOpen, setGeminiGuideOpen] = useState(false);

  // Gemini onboarding guide — collapsible, rendered right above the Gemini key field
  // (hidden entirely when managed, same as the field itself).
  const geminiGuide = (
    <div className="rounded-xl border border-violet-500/20 bg-violet-500/5 overflow-hidden">
      <button type="button" onClick={() => setGeminiGuideOpen(v => !v)}
        className="w-full flex items-center gap-3 px-4 py-3 hover:bg-violet-500/10 transition-colors text-left">
        <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-violet-500/20 border border-violet-500/30 shrink-0">
          <Sparkles className="h-3.5 w-3.5 text-violet-300" />
        </div>
        <div className="flex-1 min-w-0">
          <div className="text-sm font-semibold text-violet-200">ตั้งค่า Gemini API Key ให้พร้อมใช้งาน</div>
          <div className="text-[11px] text-violet-300/60 mt-0.5">ใช้สำหรับเสียง, ถอดซับ, keyword และ AI หลักของระบบ</div>
        </div>
        {geminiGuideOpen ? <ChevronUp className="h-4 w-4 text-violet-300/70 shrink-0" /> : <ChevronDown className="h-4 w-4 text-violet-300/70 shrink-0" />}
      </button>
      {geminiGuideOpen && (
        <div className="px-4 pb-4 pt-1 space-y-3 text-[12px] text-slate-300 leading-relaxed">
          <ol className="space-y-2 list-decimal list-inside marker:text-violet-400 marker:font-bold">
            <li>
              สร้าง key ที่{" "}
              <a href="https://aistudio.google.com/apikey" target="_blank" rel="noreferrer"
                className="text-violet-400 underline underline-offset-2 hover:text-violet-300 inline-flex items-center gap-1">
                aistudio.google.com/apikey <ExternalLink className="h-3 w-3" />
              </a>
            </li>
            <li>
              เข้า{" "}
              <a href="https://console.cloud.google.com/apis/library/generativelanguage.googleapis.com" target="_blank" rel="noreferrer"
                className="text-violet-400 underline underline-offset-2 hover:text-violet-300 inline-flex items-center gap-1">
                Cloud Console <ExternalLink className="h-3 w-3" />
              </a>{" "}
              แล้วกด <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-200 font-mono text-[11px]">Enable</span> Gemini key
            </li>
            <li>
              ถ้าต้องการใช้งานหลายคลิปต่อเนื่อง ให้ผูกบัตร Google ใน project เดียวกับ key เพื่อเพิ่มโควต้า
            </li>
          </ol>
          <div className="rounded-lg bg-violet-500/10 border border-violet-500/25 px-3 py-2 text-[11px] text-violet-100/90 leading-relaxed">
            <span className="font-semibold">แนะนำสำหรับ PRO:</span>{" "}
            ใช้ Gemini key ที่ผูกบัตร Google แล้ว เพราะโควต้าฟรีมีจำกัดและอาจหมดตอนสร้างเสียง ถอดซับ หรือหา keyword
          </div>
          <div className="rounded-lg bg-amber-500/10 border border-amber-500/25 px-3 py-2 text-[11px] text-amber-200/90 leading-relaxed">
            <span className="font-semibold">ถ้า Test ขึ้น &quot;Generative Language API ยังไม่ได้เปิด&quot;:</span>{" "}
            เข้า{" "}
            <a href="https://console.cloud.google.com/apis/library/generativelanguage.googleapis.com" target="_blank" rel="noreferrer"
              className="text-violet-400 underline underline-offset-2 hover:text-violet-300 inline-flex items-center gap-1">
              Google Cloud Console <ExternalLink className="h-3 w-3" />
            </a>{" "}
            → กดปุ่ม <span className="font-mono text-amber-100">Enable</span> → รอ 1-2 นาที แล้วลอง Test ใหม่
          </div>
          <div className="rounded-lg bg-slate-500/10 border border-slate-500/20 px-3 py-2 text-[11px] text-slate-400 leading-relaxed">
            <span className="font-semibold text-slate-300">เคล็ดลับเรื่องเสียงพากย์:</span> บัญชี PRO/BUSINESS สามารถใช้ Hero AI Voice พากย์ไทยในหน้าสร้างคลิปได้ทันที หรือเชื่อมคีย์ ElevenLabs เพิ่มเติมหากต้องการใช้เสียงโคลนเฉพาะตัว
          </div>
        </div>
      )}
    </div>
  );

  return (
    <div className="space-y-5">
      {(() => {
        const status = computeKeyStatus({
          gemini: isSet("geminiKey"), pexels: isSet("pexelsKey"), pixabay: isSet("pixabayKey"),
          elevenlabs: isSet("elevenlabsKey"), heygen: isSet("heygenKey"),
        }, managed);
        // The status card's readiness, fixed for defect #1 (false "จำเป็น" blocker):
        // a managed-stock account with NO stock key must read as ready, even though
        // the legacy tier1Complete (raw key presence) stays false for it.
        const checklist = planKeySetupChecklist({ status, managedGemini: managed, managedStock });
        const ready = !checklist.render;
        const missingLabels: string[] = [];
        if (checklist.geminiRequired && !status.gemini) missingLabels.push("Gemini key");
        if (checklist.stockRequired && !checklist.stockDone) missingLabels.push("Pexels หรือ Pixabay key");

        const field = (id: KeyId) => {
          const def = KEY_TIERS.find((k) => k.id === id)!;
          return (
            <ApiKeyField
              key={def.id} def={def}
              value={apiKeys[def.apiKeysField] || ""}
              isSaved={isSet(def.apiKeysField)}
              onChange={(v) => updateKey(def.apiKeysField, v)}
              onTest={() => handleTestKey(def.testKeyType as KeyType)}
              testResult={testResults[def.testKeyType as KeyType]}
              testing={testingKey === (def.testKeyType as KeyType)}
              onDelete={() => handleDelete(def.apiKeysField)}
            />
          );
        };

        return (
          <>
            {/* Status card */}
            {managed && managedStock ? (
              <div className="rounded-lg border border-white/10 bg-white/[0.03] px-4 py-2.5 space-y-1">
                <div className="text-sm font-medium" style={{ color: "rgb(110 231 183)" }}>✓ พร้อมสร้างวิดีโอแล้ว — ไม่ต้องใส่คีย์ใด ๆ</div>
                <div className="text-[11px] leading-relaxed" style={{ color: "var(--ui-text-muted)" }}>
                  เสียงพากย์ Gemini · ซับไทย · คลังวิดีโอ B-roll · Hero AI Image ใช้เครดิตแผน
                </div>
              </div>
            ) : (
              <div className="rounded-lg border border-white/10 bg-white/[0.03] px-4 py-2.5 text-sm font-medium"
                style={{ color: ready ? "rgb(110 231 183)" : "rgb(252 211 77)" }}>
                {ready ? "✓ พร้อมสร้างวิดีโอ" : `ยังขาด ${missingLabels.join(" และ ")} — ใส่ให้ครบเพื่อเริ่มสร้างวิดีโอ`}
              </div>
            )}

            {/* 1. เสียงโคลน / เสียงพรีเมียม (ElevenLabs) */}
            <SectionIntro
              title="เสียงโคลน / เสียงพรีเมียม"
              blurb="ใส่แล้วได้อะไร: เสียงพากย์โคลนหรือเสียงพรีเมียมคุณภาพสูงจาก ElevenLabs — ไม่ใส่ก็ใช้เสียง Gemini ได้ตามปกติ"
            />
            {field("elevenlabs")}
            <ElevenLabsModelChoice
              value={speechModel}
              saving={!speechLoaded || speechSaving}
              onChange={chooseSpeechModel}
            />

            {/* 2. พิธีกร AI (Avatar) (HeyGen) */}
            <SectionIntro
              title="พิธีกร AI (Avatar)"
              blurb="ใส่แล้วได้อะไร: มีพิธีกร AI (avatar) พูดในคลิปของคุณ ผ่าน HeyGen"
            />
            {field("heygen")}

            {/* 3. คลังวิดีโอของคุณเอง (ไม่บังคับ) (Pexels/Pixabay) — collapsed by default
                when managedStock, since the team library already serves everyone. */}
            <button type="button" onClick={() => setStockOpen((v) => !v)}
              className="flex w-full items-center gap-2 rounded-lg border border-white/10 px-3 py-2 text-sm text-slate-300 hover:bg-white/5">
              <ChevronDown className={`h-4 w-4 transition-transform ${stockOpen ? "rotate-180" : ""}`} />
              <span>คลังวิดีโอของคุณเอง (ไม่บังคับ)</span>
            </button>
            {stockOpen && (
              <>
                <p className="text-[11px] leading-relaxed" style={{ color: "var(--ui-text-muted)" }}>
                  {managedStock
                    ? "ระบบมีคลังกลางให้แล้ว ใส่คีย์ของคุณเองถ้าอยากได้โควต้าค้นหาแยกของตัวเอง"
                    : "คลิป B-roll อัตโนมัติต้องมี Pexels หรือ Pixabay อย่างน้อย 1 ตัว"}
                </p>
                {field("pexels")}
                {field("pixabay")}
              </>
            )}

            {/* 4. Gemini key + guide — only when NOT managed */}
            {!managed && (
              <>
                <SectionIntro title="Gemini API Key" blurb={KEY_TIERS.find((k) => k.id === "gemini")!.desc} />
                {geminiGuide}
                {field("gemini")}
              </>
            )}

            {isAdmin && (
              <>
                <div className="mt-2 text-xs font-semibold uppercase tracking-wide text-fuchsia-200">
                  Admin — แหล่งภาพทดลอง (ซ่อนจาก user)
                </div>
                {field("kie")}
                {field("unsplash")}
                {field("flickr")}
              </>
            )}
          </>
        );
      })()}

      <div className="flex items-center justify-end gap-3 border-t pt-4" style={{ borderColor: "var(--ui-divider)" }}>
        <button type="button" onClick={handleDiscard} disabled={!dirty}
          className="rounded-lg px-4 py-2 text-sm transition-colors hover:opacity-80 disabled:opacity-30"
          style={{ color: "var(--ui-text-muted)" }}>
          ยกเลิก
        </button>
        <button type="button" onClick={handleSave} disabled={loading || !dirty}
          className="flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold text-white transition-all hover:opacity-90 disabled:opacity-40"
          style={{ background: "linear-gradient(180deg,#8B66F8,#6C4CF4)" }}>
          {loading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
          บันทึก
        </button>
      </div>
    </div>
  );
}

const SPEECH_MODELS: Array<{ id: ElevenLabsSpeechModel; title: string; detail: string }> = [
  { id: "v3", title: "เสียงเดิม · v3", detail: "โมเดลที่ใช้อยู่ตอนนี้" },
  { id: "v4", title: "เสียงใหม่ · v4 (ล่าสุด)", detail: "ชัดและมีอารมณ์กว่า ใช้ Voice ID เดิม ไม่ต้อง clone ใหม่" },
];

export function ElevenLabsModelChoice({
  value,
  saving,
  onChange,
}: {
  value: ElevenLabsSpeechModel;
  saving: boolean;
  onChange: (next: ElevenLabsSpeechModel) => void;
}) {
  return (
    <fieldset
      className="rounded-lg border border-white/10 px-4 py-3"
      disabled={saving}
    >
      <legend className="px-1 text-xs font-semibold text-slate-200">โมเดลเสียง ElevenLabs</legend>
      <p className="mb-2 text-[11px] leading-relaxed text-slate-400">
        ใช้กับคลิปถัดไป ทั้งตัวอย่างเสียงและคลิปที่สร้างใหม่
      </p>
      <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="โมเดลเสียง ElevenLabs">
        {SPEECH_MODELS.map((model) => {
          const selected = value === model.id;
          return (
            <button
              key={model.id}
              type="button"
              role="radio"
              aria-checked={selected}
              onClick={() => onChange(model.id)}
              className="rounded-lg border px-3 py-2 text-left transition-colors disabled:opacity-60"
              style={{
                borderColor: selected ? "hsl(252 70% 65% / 0.7)" : "rgba(255,255,255,0.1)",
                background: selected ? "hsl(252 70% 65% / 0.12)" : "transparent",
              }}
            >
              <span className="block text-sm font-medium text-slate-100">{model.title}</span>
              <span className="mt-0.5 block text-[11px] leading-relaxed text-slate-400">{model.detail}</span>
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}
