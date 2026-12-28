/** Offline published recipe → restored insert → real canvas regressions.
 * TEMPLATE37_CATALOG=/absolute/catalog.jsonl node --import tsx scripts/verify-template37-numeric-rendering.ts
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createCanvas } from '@napi-rs/canvas';
import { markMotionCatalogSample, normalizeMotionTemplateConfig, splitMeaningfulPhrases, trimPhraseAtWordBoundary } from '../src/lib/motion-broll-catalog';
import { writePickedInsertsFromScript } from '../src/lib/style-motion-card';
import { normalizeStyleCommunityWindowOverrides } from '../src/lib/style-community-window-overrides';
import { paintMotionBrollCanvas } from '../src/remotion/MotionBrollScene';
const catalog = readFileSync(process.env.TEMPLATE37_CATALOG!, 'utf8').trim().split('\n').map(s => JSON.parse(s));
function draw(slug: string, text: string) {
  const recipe = catalog.find(i => i.slug === slug).recipe;
  const picked = normalizeStyleCommunityWindowOverrides(JSON.parse(JSON.stringify({ '1': {
    motionTemplate: markMotionCatalogSample(normalizeMotionTemplateConfig(recipe.motionTemplate)!), itemSlug: slug, version: '1',
  }})))!;
  const config = writePickedInsertsFromScript(picked, [{text:'เปิดเรื่อง'}, {text}, {text:'จบเรื่อง'}])!['1'].motionTemplate;
  const canvas = createCanvas(540,960), ctx = canvas.getContext('2d'), lines: string[] = [];
  const fill = ctx.fillText.bind(ctx);
  ctx.fillText = (s,x,y,w) => { lines.push(s); fill(s,x,y,w); };
  paintMotionBrollCanvas(canvas as unknown as HTMLCanvasElement, config, .95, { look: 2 });
  return {config, lines, text: lines.join('').replace(/\s/gu,'')};
}
for (const [text, quantities] of [
  ['ราคาเดิม 590 บาท ตอนนี้เหลือ 490 บาท', ['590 บาท','490 บาท']],
  ['ราคาเดิม 1,290 บาท ตอนนี้เหลือ 990 บาท', ['1,290 บาท','990 บาท']],
  ['ราคาเดิมห้าร้อยเก้าสิบบาท ตอนนี้เหลือสี่ร้อยเก้าสิบบาท', ['ห้าร้อยเก้าสิบบาท','สี่ร้อยเก้าสิบบาท']],
  ['สินค้ารุ่นแรก 18 ชิ้น รุ่นถัดไป 20 ชิ้น', ['18 ชิ้น','20 ชิ้น']],
] as const) test('painted quantities '+text, () => {
  const phrases = splitMeaningfulPhrases(text);
  assert.equal(phrases.length,2);
  quantities.forEach((q,i)=>assert.ok(phrases[i].includes(q), JSON.stringify(phrases)));
  const d=draw('motion-bento-affiliate-verdict',text);
  for(const q of quantities) assert.ok(d.text.includes(q.replace(/\s/gu,'')),d.text);
});
for(const [text,value] of [
  ['ใช้เวลาสิบถึงยี่สิบนาที','สิบถึงยี่สิบนาที'], ['ใช้เวลา 10 ถึง 20 นาที','10 ถึง 20 นาที'],
  ['รับเงินคืนสูงสุด 35%','สูงสุด 35%'], ['ราคาเริ่มต้น 500 บาท','เริ่มต้น 500 บาท'],
  ['ค่าบริการมากกว่า 500 บาท','มากกว่า 500 บาท'],
  ['แคมเปญสำหรับลูกค้าสมาชิกใหม่รับเงินคืนสูงสุด 35%','สูงสุด 35%'],
  ['สัปดาห์นี้อ่านหนังสือไปแล้ว 42 หน้า','42 หน้า'],
  ['สัปดาห์นี้อ่านหนังสือไปแล้วสี่สิบสองหน้า','สี่สิบสองหน้า'],
]) test('complete rendered metric '+text,()=>{
  const d=draw('motion-hyperframe-kinetic-stat',text);
  assert.equal(d.config.badgeText,value);
  const compact=value.replace(/\s/gu,'');
  assert.ok(d.text.includes(compact),d.text);
  assert.equal(d.text.split(compact).length-1,1,d.text);
});
test('quantity title budgets retain units',()=>{
  assert.ok(trimPhraseAtWordBoundary('สัปดาห์นี้อ่านหนังสือไปแล้ว 42 หน้า',22).includes('42 หน้า'));
  assert.ok(trimPhraseAtWordBoundary('มีคนเข้าร่วมงานแล้ว 42 คน',22).includes('42 คน'));
});
test('paper headline is spoken once and every dossier item is painted',()=>{
  const headline=draw('motion-paper-headline-highlighter','ข่าวดีสำหรับนักอ่าน ห้องสมุดเปิดเพิ่มวันอาทิตย์แล้ว');
  assert.equal(headline.text.split('ข่าวดีสำหรับนักอ่าน').length-1,1,headline.text);
  assert.ok(headline.text.includes('ห้องสมุดเปิดเพิ่มวันอาทิตย์แล้ว'));
  const dossier=draw('motion-paper-evidence-dossier','บนโต๊ะมีรูปถ่าย ใบเสร็จ แล้วก็แผนที่ที่วงไว้');
  for(const word of ['รูปถ่าย','ใบเสร็จ','แผนที่ที่วงไว้']) assert.ok(dossier.text.includes(word),dossier.text);
});

for (const text of [
  'ไม่ลดราคาจาก 200 บาท เหลือ 100 บาท', 'ถ้าลดเวลาจาก 20 นาที เหลือ 5 นาที',
  'ยอดขายอาจเพิ่มขึ้น 35%', 'ยอดขายเพิ่มขึ้นไม่เกิน 35%', 'ยอดขายเพิ่มขึ้นประมาณ 35%',
  'แบตเตอรี่เหลือ 37% เป็นอย่างต่ำ', 'แบตเตอรี่เหลือ 37% ขึ้นไป',
]) test('rendered scope survives '+text, () => {
  const d=draw('motion-hyperframe-kinetic-stat',text);
  assert.equal(d.config.badgeText,undefined);
  assert.ok(d.text.includes(text.replace(/\s/gu,'')),d.text);
});
