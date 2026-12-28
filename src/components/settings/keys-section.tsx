"use client";

/** คีย์เชื่อมต่อ: the keys of other services. A key that is kept is never shown, not even a part of it. */
import { useState } from "react";
import { KitIcon } from "@/components/create/kit";
import type { ElevenLabsSpeechModel } from "@/lib/elevenlabs-model";
import { computeKeyStatus, KEY_TIERS, planKeySetupChecklist, type KeyId } from "@/lib/key-tiers";
import { useApiKeys } from "./api-key-settings";
import { AskOnce, MainButton, NotRead, Waiting } from "./se-parts";

type Keys = ReturnType<typeof useApiKeys>;

/** What the key is for, and what stops working without it. */
const SAYS: Record<KeyId, { gives: string; gone: string }> = {
  elevenlabs: { gives: "ใช้เสียงโคลนหรือเสียงพรีเมียม ถ้าใช้ Gemini ไม่ต้องใส่", gone: "คลิปที่ใช้เสียง ElevenLabs จะทำไม่ได้จนกว่าจะใส่คีย์ใหม่" },
  heygen: { gives: "ใส่เมื่อใช้พิธีกร AI ในคลิป", gone: "คลิปที่มีพิธีกร AI จะทำไม่ได้จนกว่าจะใส่คีย์ใหม่" },
  pexels: { gives: "คลังวิดีโอฟรีสำหรับภาพประกอบ", gone: "ระบบจะไม่ค้นหาวิดีโอด้วยคีย์นี้อีก" },
  pixabay: { gives: "คลังวิดีโอฟรีอีกแหล่ง", gone: "ระบบจะไม่ค้นหาวิดีโอด้วยคีย์นี้อีก" },
  gemini: { gives: "ช่วยเขียนบท พากย์เสียง และหาคำค้นภาพ", gone: "จะทำคลิปไม่ได้จนกว่าจะใส่คีย์ใหม่" },
  kie: { gives: "รูปและวิดีโอจาก kie.ai ผู้ใช้จ่ายเครดิตเอง", gone: "ภาพจากแหล่งนี้จะใช้ไม่ได้" },
  unsplash: { gives: "แหล่งภาพสำรอง", gone: "ภาพจากแหล่งนี้จะใช้ไม่ได้" },
  flickr: { gives: "แหล่งภาพสำรอง ภาพแบบ Creative Commons", gone: "ภาพจากแหล่งนี้จะใช้ไม่ได้" },
};

function KeyField({ id, keys }: { id: KeyId; keys: Keys }) {
  const def = KEY_TIERS.find((key) => key.id === id)!;
  const type = def.testKeyType as Parameters<Keys["handleTestKey"]>[0];
  const [seen, setSeen] = useState(false);
  const [asking, setAsking] = useState(false);
  const [removing, setRemoving] = useState(false);
  const typed = keys.apiKeys[def.apiKeysField] ?? "";
  const kept = keys.saved[def.apiKeysField]?.set === true;
  const result = keys.testResults[type];
  const testing = keys.testingKey === type;
  return (
    <div className="se-key" data-key={id}>
      <div className="se-key-top">
        <label htmlFor={`se-key-${id}`}>{def.label}</label>
        <span className={kept ? "se-kept" : "se-status"}>{kept ? <><KitIcon name="ok" />ตั้งแล้ว</> : "ยังไม่ได้ตั้ง"}</span>
      </div>
      <p id={`se-key-${id}-says`}>{SAYS[id].gives}</p>
      <div className="se-key-in">
        <input
          id={`se-key-${id}`} className="se-in" type={seen ? "text" : "password"} value={typed} aria-describedby={`se-key-${id}-says`}
          autoComplete="off" autoCapitalize="off" spellCheck={false} data-1p-ignore data-lpignore="true"
          placeholder={kept ? "วางคีย์ใหม่เพื่อเปลี่ยน" : "วางคีย์ที่นี่"} onChange={(event) => {
            // A key is erased by its own button only, never because a field was left empty.
            if (event.target.value.trim()) keys.updateKey(def.apiKeysField, event.target.value);
            else keys.forgetKey(def.apiKeysField);
          }}
        />
        {typed && <button type="button" className="pk-lk" aria-label={`${seen ? "ซ่อน" : "ดู"}คีย์ ${def.label} ที่พิมพ์`} onClick={() => setSeen(!seen)}>{seen ? "ซ่อน" : "ดู"}</button>}
      </div>
      <div className="se-key-do">
        {typed && (
          <button type="button" className="pk-b2" disabled={keys.testingKey !== null} onClick={() => void keys.handleTestKey(type).then(keys.fetchApiKeys)}>{testing ? "กำลังทดสอบ" : "บันทึกและทดสอบ"}</button>
        )}
        {!asking && <a className="pk-lk" href={def.getUrl} target="_blank" rel="noopener noreferrer">{def.free ? "ไปเอาคีย์ (ฟรี)" : "ไปเอาคีย์"}<span className="sr-only"> {def.label} เปิดหน้าต่างใหม่</span></a>}
        {kept && (
          <AskOnce
            label="ลบคีย์" name={def.label} question={`ลบ ${def.label}? ${SAYS[id].gone}`} yes="ลบคีย์นี้" no="เก็บไว้" asking={asking} onAsk={setAsking} busy={removing}
            onYes={() => { setRemoving(true); void keys.handleDelete(def.apiKeysField).finally(() => { setRemoving(false); setAsking(false); setSeen(false); }); }}
          />
        )}
      </div>
      <p className="se-result" role="status" data-ok={result?.ok}>{result && <><KitIcon name={result.ok ? "ok" : "x"} />{result.message}</>}</p>
    </div>
  );
}

const MODELS: { id: ElevenLabsSpeechModel; title: string; detail: string }[] = [
  { id: "v3", title: "เสียงเดิม · v3", detail: "รุ่นที่ใช้อยู่ตอนนี้" },
  { id: "v4", title: "เสียงใหม่ · v4 (ล่าสุด)", detail: "ชัดและมีอารมณ์กว่า ใช้ Voice ID เดิม ไม่ต้องโคลนใหม่" },
];

function SpeechModel({ keys }: { keys: Keys }) {
  return (
    <fieldset className="se-models" disabled={!keys.speechLoaded || keys.speechSaving}>
      <legend>รุ่นเสียง ElevenLabs</legend>
      <p>ใช้กับตัวอย่างเสียงและคลิปใหม่</p>
      {MODELS.map((model) => (
        <label key={model.id} className="se-way">
          <input type="radio" name="se-model" value={model.id} checked={keys.speechModel === model.id} onChange={() => void keys.chooseSpeechModel(model.id)} />
          <span className="se-dot" aria-hidden="true" /><span><b>{model.title}</b>{model.detail}</span>
        </label>
      ))}
    </fieldset>
  );
}

const GOOGLE_API = "https://console.cloud.google.com/apis/library/generativelanguage.googleapis.com";

/** The way to a Gemini key that works. Both steps are needed, or Google answers 403. */
function GeminiGuide() {
  return (
    <details className="se-guide">
      <summary>วิธีตั้งค่า Gemini ให้พร้อมใช้<KitIcon name="chev" /></summary>
      <ol>
        <li>สร้างคีย์ที่ <a className="se-word" href="https://aistudio.google.com/app/apikey" target="_blank" rel="noreferrer">aistudio.google.com</a></li>
        <li>เปิด <a className="se-word" href={GOOGLE_API} target="_blank" rel="noreferrer">Google Cloud Console</a> แล้วกด Enable ที่ Generative Language API</li>
      </ol>
      <details>
        <summary>แก้ปัญหาเมื่อเชื่อมต่อไม่ได้<KitIcon name="chev" /></summary>
        <p>ถ้าขึ้น Error 403 ให้ตรวจว่าเปิด API ตามข้อ 2 แล้ว รอ 1–2 นาทีแล้วลองอีกครั้ง</p>
      </details>
      <p>โควตาฟรีอาจหมดระหว่างทำเสียงหรือซับ หากต้องการใช้ต่อแบบเสียเงิน ให้ผูกบัตรกับโปรเจกต์เดียวกับคีย์</p>
      <p>บัญชี PRO และ BUSINESS ใช้ Hero AI Voice พากย์ไทยได้ทันที ไม่ต้องใส่คีย์เสียงเพิ่ม</p>
    </details>
  );
}

export default function KeysSection() {
  const keys = useApiKeys();
  const { managed, managedStock, saved, isAdmin, stockOpen, setStockOpen, dirty, loading } = keys;
  if (!keys.loaded) return <Waiting>กำลังดูว่าตั้งคีย์อะไรไว้แล้ว</Waiting>;
  if (keys.loadFailed && !Object.keys(saved).length) return <NotRead what="ยังอ่านไม่ได้ว่าตั้งคีย์อะไรไว้แล้ว" onAgain={() => void keys.fetchApiKeys()} />;

  const has = (field: keyof typeof saved) => saved[field]?.set === true;
  const status = computeKeyStatus({ gemini: has("geminiKey"), pexels: has("pexelsKey"), pixabay: has("pixabayKey"), elevenlabs: has("elevenlabsKey"), heygen: has("heygenKey") }, managed);
  const list = planKeySetupChecklist({ status, managedGemini: managed, managedStock });
  const missing = [list.geminiRequired && !status.gemini && "คีย์ Gemini", list.stockRequired && !list.stockDone && "คีย์ Pexels หรือ Pixabay"].filter(Boolean);

  return (
    <form className="se-form" onSubmit={(event) => { event.preventDefault(); if (dirty && !loading) void keys.handleSave(); }}>
      <p className="se-lead">
        {managed && managedStock
          ? <><b>พร้อมสร้างวิดีโอแล้ว</b> มีเสียงพากย์ ซับไทย และคลังวิดีโอให้ ไม่ต้องใส่คีย์เพิ่ม</>
          : list.render
            ? <b>ยังขาด {missing.join(" และ ")}</b>
            : <b>พร้อมสร้างวิดีโอ</b>}
      </p>
      {!managed && <><KeyField id="gemini" keys={keys} /><GeminiGuide /></>}
      <KeyField id="elevenlabs" keys={keys} />
      <SpeechModel keys={keys} />
      <KeyField id="heygen" keys={keys} />
      <section className="se-part">
        <button type="button" className="pk-lk se-more" aria-expanded={stockOpen} onClick={() => setStockOpen(!stockOpen)}>คลังวิดีโอของคุณเอง{managedStock && " (ไม่บังคับ)"}<KitIcon name="chev" /></button>
        {stockOpen && (
          <>
            <p className="se-quiet">{managedStock ? "ใส่คีย์หากต้องการโควตาค้นหาแยกจากคลังกลาง" : "ภาพประกอบอัตโนมัติต้องมี Pexels หรือ Pixabay อย่างน้อย 1 ตัว"}</p>
            <KeyField id="pexels" keys={keys} />
            <KeyField id="pixabay" keys={keys} />
          </>
        )}
      </section>
      {isAdmin && (
        <section className="se-part" aria-labelledby="se-admin">
          <h3 id="se-admin">แหล่งภาพทดลอง เห็นเฉพาะผู้ดูแล</h3>
          <KeyField id="kie" keys={keys} />
          <KeyField id="unsplash" keys={keys} />
          <KeyField id="flickr" keys={keys} />
        </section>
      )}
      <div className="se-acts">
        <MainButton type="submit" icon="ok" disabled={!dirty || loading}>{loading ? "กำลังบันทึก" : "บันทึกคีย์"}</MainButton>
        {dirty && <button type="button" className="pk-lk" disabled={loading} onClick={keys.handleDiscard}>ไม่บันทึก</button>}
      </div>
    </form>
  );
}
