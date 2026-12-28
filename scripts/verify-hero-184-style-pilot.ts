import assert from "node:assert/strict";
import { fixtures, gate } from "./style-pilot";
import { planMotionSceneForWindow, motionTemplateEntry } from "../src/lib/motion-broll-catalog";
import { paintMotionBrollCanvas } from "../src/remotion/MotionBrollScene";
import { createCanvas } from "@napi-rs/canvas";

assert.equal(fixtures.length, 50);
assert.equal(new Set(fixtures.map(f => f.script)).size, 50);
const full = fixtures.map(f => ({id:f.id, points:[25,20,15,15,15,10], critical:false}));
assert.equal(gate(full),"pass");
assert.equal(gate(full.slice(1)),"pending");
assert.equal(gate([...full.slice(1),full[1]]),"pending");
assert.equal(gate(full.map((r,i)=> i ? r : {...r, critical:true})),"fail");
assert.equal(gate(full.map((r,i)=> i ? r : {...r, points:[26,20,15,15,15,10]})),"pending");
const misses = (n:number)=>full.map((r,i)=> i>=n ? r : {...r, points:[10,10,10,10,10,10]});
assert.equal(gate(misses(1)),"pass");
assert.equal(gate(misses(2)),"fail");
assert.equal(gate(full.map((r,i)=> i ? r : {...r, points:[25,20,15,15,15]})),"pending");
for (const f of fixtures) {
  const card = planMotionSceneForWindow({
    themeId:motionTemplateEntry(f.templateId).themeId, templateId:f.templateId,
    spokenText:f.script, windowIndex:1, totalWindows:3,
  });
  assert.equal(card.copySource,"script",f.id);
  const canvas = createCanvas(375,667);
  for (const t of [.15,.5,.9]) paintMotionBrollCanvas(canvas as unknown as HTMLCanvasElement,card,t, { look: 2 });
}
console.log("PASS 50 original briefs, 150 phone frames and release gate controls");
