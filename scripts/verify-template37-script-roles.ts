/** Offline actual published recipes, bundled Kanit and real Chromium paint.
 * TEMPLATE37_CATALOG=... TEMPLATE37_BRIEFS=... TEMPLATE37_EVIDENCE_DIR=... node --import tsx scripts/verify-template37-script-roles.ts
 */
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { build, stop } from 'esbuild';
import puppeteer from 'puppeteer';
import type { MotionTemplateConfig } from '../src/lib/motion-broll-catalog';

type Api = {
  markMotionCatalogSample: typeof import('../src/lib/motion-broll-catalog').markMotionCatalogSample;
  normalizeMotionTemplateConfig: typeof import('../src/lib/motion-broll-catalog').normalizeMotionTemplateConfig;
  planMotionSceneForWindow: typeof import('../src/lib/motion-broll-catalog').planMotionSceneForWindow;
  paintMotionBrollCanvas: typeof import('../src/remotion/MotionBrollScene').paintMotionBrollCanvas;
  writePickedInsertsFromScript: typeof import('../src/lib/style-motion-card').writePickedInsertsFromScript;
  normalizeStyleCommunityWindowOverrides: typeof import('../src/lib/style-community-window-overrides').normalizeStyleCommunityWindowOverrides;
};
declare global { interface Window { roleApi: Api; roleCaption: (text:string)=>number[][] } }
type Case = {name:string; text:string; recipe:MotionTemplateConfig; expected:string[]; mobile?:boolean; override?:boolean; progress?:number};
const compact=(s:string)=>s.replace(/\s/gu,'');
async function main() {
  const catalog: {slug:string;recipe:{motionTemplate:MotionTemplateConfig}}[]=readFileSync(process.env.TEMPLATE37_CATALOG!,'utf8').trim().split('\n').map(s=>JSON.parse(s));
  const briefs: {slug:string;script:string}[]=JSON.parse(readFileSync(process.env.TEMPLATE37_BRIEFS!,'utf8'));
  const out=process.env.TEMPLATE37_EVIDENCE_DIR ?? 'artifacts/template37-script-roles';
  mkdirSync(out,{recursive:true});
  const recipe=(slug:string)=>catalog.find(x=>x.slug===slug)!.recipe.motionTemplate;
  const hyper=recipe('motion-hyperframe-kinetic-stat');
  const chat=recipe('motion-chat-customer-social-proof');
  const cases:Case[]=[];
  for(const slug of ['motion-chat-customer-social-proof','motion-chat-notification-stack','motion-cue-step-checklist']) {
    const text=briefs.find(b=>b.slug===slug)!.script;
    cases.push({name:slug,text,recipe:recipe(slug),expected:text.split(' '),mobile:true});
  }
  for(const suffix of ['ห้องอ่านหนังสือเปิดถึงหกโมงเย็น เด็กเล็กเข้าร่วมกิจกรรมฟรี','ห้องอ่านหนังสือเปิดเพิ่ม 42 วัน เด็กเล็กเข้าร่วมกิจกรรมฟรี']) {
    const text='ข่าวดีสำหรับนักอ่าน ห้องสมุดเปิดเพิ่มวันอาทิตย์แล้ว '+suffix;
    cases.push({name:'hyper-long-'+cases.length,text,recipe:hyper,expected:['ข่าวดีสำหรับนักอ่าน','ห้องสมุดเปิดเพิ่มวันอาทิตย์แล้ว',suffix.split(' เด็ก')[0],'เด็กเล็กเข้าร่วมกิจกรรมฟรี']});
  }
  const longClause='ห้องสมุดปรับปรุงพื้นที่อ่านหนังสือสำหรับนักเรียนและครอบครัวให้สะดวกสบายพร้อมเปิดให้เข้าร่วมกิจกรรมได้ทุกวันอาทิตย์';
  cases.push({name:'hyper-long-unspaced',text:longClause,recipe:hyper,expected:[longClause]});
  for(const text of ['ตัวอย่างแชต ลูกค้าถามว่ามีสีแดงไหม ร้านตอบว่ายังไม่มีค่ะ','ตัวอย่างแชต ลูกค้าถามว่าราคาเริ่มต้น 500 บาทใช่ไหม','ตัวอย่างแชต ถ้าลูกค้าถามว่ามีสีเขียวไหม ร้านอาจตอบว่าต้องตรวจสอบก่อน']) {
    cases.push({name:'chat-scope-'+cases.length,text,recipe:chat,expected:[text],mobile:true});
  }
  const steps=['ตรวจสอบรายละเอียดทั้งหมดในเอกสารก่อนจัดส่งให้ทีมงาน','ตรวจสอบจำนวนเอกสารที่แนบมาพร้อมกับข้อความให้ครบถ้วน','แล้วส่งเอกสารทั้งหมดให้ผู้รับตรวจสอบอีกครั้งก่อนเผยแพร่'];
  cases.push({name:'cue-wrapped-steps',text:steps.join(' '),recipe:recipe('motion-cue-step-checklist'),expected:steps,mobile:true});
  cases.push({name:'authored',text:'ข่าวดีสำหรับนักอ่าน ห้องสมุดเปิดเพิ่มวันอาทิตย์แล้ว',recipe:hyper,expected:['หัวข้อที่ผู้เขียนกำหนด','รายละเอียดที่ผู้เขียนกำหนด'],override:true});
  const checklist=recipe('motion-cue-step-checklist');
  for(const [name,expected] of Object.entries({
    conjunctions:['ตั้งชื่อไฟล์','และ ตรวจคำสะกด','แล้ว กดส่งงาน'],
    stages:['ขั้นแรก ตั้งชื่อไฟล์','ขั้นที่สอง ตรวจคำสะกด','ขั้นที่สาม กดส่งงาน'],
    numbered:['1. ตั้งชื่อไฟล์','2. ตรวจคำสะกด','3. กดส่งงาน'],
    units:['๑) รอ 10 นาที','๒) ตรวจ 20 ชิ้น','๓) ส่งรายงาน'],
    conditional:['ถ้าไม่มีข้อมูล อย่า กดส่งงาน'],
  })) {
    cases.push({name:'cue-'+name,text:expected.join(' '),recipe:checklist,expected,mobile:true});
  }
  const actions=['ตั้งชื่อไฟล์','ตรวจคำสะกด','แนบเอกสาร','ตรวจผู้รับ','ส่งงาน'];
  cases.push({name:'cue-first-page',text:actions.join(' '),recipe:checklist,expected:actions.slice(0,3),progress:.45,mobile:true});
  cases.push({name:'cue-last-page',text:actions.join(' '),recipe:checklist,expected:['04',actions[3],'05',actions[4]],progress:.95,mobile:true});
  const bundle=await build({stdin:{contents:`
    import {markMotionCatalogSample,normalizeMotionTemplateConfig,planMotionSceneForWindow} from './src/lib/motion-broll-catalog';
    import {paintMotionBrollCanvas} from './src/remotion/MotionBrollScene';
    import {writePickedInsertsFromScript} from './src/lib/style-motion-card';
    import {normalizeStyleCommunityWindowOverrides} from './src/lib/style-community-window-overrides';
    import React from 'react'; import {createRoot} from 'react-dom/client'; import {flushSync} from 'react-dom';
    import {renderSubEl} from './src/app/(dashboard)/video-editor/_components/subtitle-renderer';
    const root=createRoot(document.getElementById('caption'));
    window.roleCaption=text=>{flushSync(()=>root.render(text?renderSubEl(text,'#fff','#FFE500',false,'box-rounded','Kanit',62,700,1,'pop',-1,1,false,false,2,false,undefined,undefined,2):null));return [...document.getElementById('caption').children].map(e=>{const r=e.getBoundingClientRect();return [r.x,r.y,r.width,r.height].map(v=>v*375/1080);});};
    window.roleApi={markMotionCatalogSample,normalizeMotionTemplateConfig,planMotionSceneForWindow,paintMotionBrollCanvas,writePickedInsertsFromScript,normalizeStyleCommunityWindowOverrides};
  `,resolveDir:process.cwd(),loader:'tsx'},bundle:true,write:false,format:'iife',platform:'browser',define:{'process.env.NODE_ENV':'"production"','process.env.NEXT_PUBLIC_SUBTITLE_FIT_V2':'"1"'},logLevel:'silent'});
  const chrome='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  const browser=await puppeteer.launch({headless:true,...(existsSync(chrome)?{executablePath:chrome}:{})});
  const errors:string[]=[];
  try {
    const page=await browser.newPage();
    await page.setViewport({width:1080,height:1920});
    await page.setContent('<style>body{margin:0;background:#111}#caption{position:absolute;top:78%;left:0;right:0;transform:translateY(-50%);display:flex;justify-content:center;align-items:center}</style><canvas width="1080" height="1920"></canvas><div id="caption"></div>');
    await page.addScriptTag({content:bundle.outputFiles[0].text});
    for(const weight of [400,500,600,700]) {
      const data=readFileSync(`src/remotion/fonts/kanit/kanit-thai-${weight}-normal.woff2`).toString('base64');
      await page.evaluate(async({data,weight})=>{document.fonts.add(await new FontFace('Kanit',`url(data:font/woff2;base64,${data})`,{weight:String(weight)}).load());},{data,weight});
    }
    const results=[];
    for(const test of cases) for(const captions of [false,true]) for(const hidden of [false,true]) {
      const result=await page.evaluate(({test,captions,hidden})=>{
        const a=window.roleApi;
        const marked=a.markMotionCatalogSample(a.normalizeMotionTemplateConfig(test.recipe)!);
        if(test.override) marked.props={...marked.props,title:'หัวข้อที่ผู้เขียนกำหนด',items:['รายละเอียดที่ผู้เขียนกำหนด']};
        const config=a.writePickedInsertsFromScript(a.normalizeStyleCommunityWindowOverrides({'1':{motionTemplate:marked}}),[{text:''},{text:test.text},{text:''}])!['1'].motionTemplate;
        const capped=a.normalizeMotionTemplateConfig({...test.recipe,props:{copySource:'script',title:'ก'.repeat(100),items:['ก'.repeat(100)]}})!;
        const saved=JSON.stringify(config),canvas=document.querySelector('canvas')!,ctx=canvas.getContext('2d')!;
        const draws:{text:string;effective:number;rect:number[];alpha:number}[]=[];
        const original=ctx.fillText.bind(ctx);
        ctx.fillText=(text,x,y,max)=>{
          const m=ctx.measureText(text),t=ctx.getTransform(),size=Number(ctx.font.match(/([\d.]+)px/)?.[1]);
          const squeeze=max?Math.min(1,max/m.width):1;
          const left=ctx.textAlign==='center'?x-m.width*squeeze/2:ctx.textAlign==='right'?x-m.width*squeeze:x;
          draws.push({text,effective:size*t.a*375/1080*squeeze,alpha:ctx.globalAlpha,rect:[(left*t.a+t.e)*375/1080,((y-m.actualBoundingBoxAscent)*t.d+t.f)*375/1080,m.width*squeeze*t.a*375/1080,(m.actualBoundingBoxAscent+m.actualBoundingBoxDescent)*t.d*375/1080]});original(text,x,y,max);
        };
        a.paintMotionBrollCanvas(canvas,config,test.progress ?? .7,{ look: 2, coveredByCaptions:captions,suppressTopHeader:hidden});ctx.fillText=original;
        const captionRects=window.roleCaption(captions?test.text:'');
        return {name:test.name,text:test.text,captions,hidden,config,draws,captionRects,unchanged:JSON.stringify(config)===saved,caps:[capped.title?.length,capped.items?.[0].length]};
      },{test,captions,hidden});
      results.push(result);
      await page.screenshot({path:path.join(out,`${test.name}-${captions?'captions':'clean'}-${hidden?'hidden':'header'}.png`)});
      try {
        assert.ok(result.unchanged,'mutated config');
        assert.deepEqual(result.caps,[80,80],'normalizer storage limits changed');
        const content=result.draws.filter(d=>d.alpha>.5 && d.text.trim());
        const text=compact(content.map(d=>d.text).join(''));
        for(const expected of test.expected) assert.ok(text.includes(compact(expected)),`missing ${expected}: ${text}`);
        for(const expected of test.expected) if(!test.name.startsWith('chat-scope')) assert.equal(text.split(compact(expected)).length-1,1,`repeated ${expected}: ${text}`);
        assert.ok(!/[★⭐]/u.test(text),'unsupported stars');
        if(test.name.startsWith('hyper-long')) {
          const body=content.filter(d=>d.text !== result.config.headerText);
          assert.equal(compact(body.map(d=>d.text).join('')),compact(test.text),'body has truncated, repeated or reordered clauses');
        }
        const substantive=content.filter(d=>/[ก-๙]/u.test(d.text) || /^0[1-3]$/u.test(d.text));
        if(test.mobile) for(const d of substantive) assert.ok(d.effective>=15.9,`small ${JSON.stringify(d)}`);
        for(const d of content) {
          const [x,y,w,h]=d.rect;
          assert.ok(x>=0 && x+w<=375 && y>=0 && y+h<=667,`out of bounds ${JSON.stringify(d)}`);
        }
        for(let i=0;i<content.length;i++) for(const d of content.slice(i+1)) {
          const [x,y,w,h]=content[i].rect,[X,Y,W,H]=d.rect;
          assert.ok(!(Math.min(x+w,X+W)-Math.max(x,X)>2 && Math.min(y+h,Y+H)-Math.max(y,Y)>2),`overlap ${content[i].text} / ${d.text}`);
        }
        if(captions && test.mobile) for(const d of substantive) for(const [X,Y,W,H] of result.captionRects) {
          const [x,y,w,h]=d.rect;
          assert.ok(!(Math.min(x+w,X+W)-Math.max(x,X)>2 && Math.min(y+h,Y+H)-Math.max(y,Y)>2),`caption overlap ${d.text}`);
        }
      } catch(e) {errors.push(`${test.name}, captions=${captions}, hidden=${hidden}: ${(e as Error).message}`);}
    }
    writeFileSync(path.join(out,'painted.json'),JSON.stringify(results,null,2));
    console.log(`${results.length} browser states; ${errors.length} failures`);
    assert.deepEqual(errors,[]);
  } finally {await browser.close();stop();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
