/** Offline published-recipe replay. No provider calls; temporary SQLite only.
 * TEMPLATE37_CATALOG=/absolute/catalog.jsonl node --import tsx scripts/verify-template37-inserts.ts
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const localRequire = createRequire(import.meta.url);
// Allow the server boundary in this offline Node process while retaining client React for the painter.
localRequire.cache[localRequire.resolve('server-only')] = {exports:{}} as NodeJS.Module;
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createCanvas } from '@napi-rs/canvas';
import { normalizeStyleCommunityWindowOverrides, applyStyleCommunityWindowOverridesToBgVideos } from '../src/lib/style-community-window-overrides';
import { placeStyleMotionCard, styleMotionCardFromSnapshotJson, writePickedInsertsFromScript } from '../src/lib/style-motion-card';
import { planMotionSceneForWindow, type MotionTemplateConfig } from '../src/lib/motion-broll-catalog';
import { paintMotionBrollCanvas } from '../src/remotion/MotionBrollScene';
import { motionQuantities } from '../src/lib/motion-text';
import { extractStatCalloutFromText } from '../src/lib/stat-cards';

const catalogPath = process.env.TEMPLATE37_CATALOG;
if (!catalogPath) throw new Error('TEMPLATE37_CATALOG must name the archived published JSONL, never substitute seed data');
const catalog = readFileSync(catalogPath, 'utf8').trim().split('\n').map(line => JSON.parse(line));
assert.equal(catalog.length, 37);
const dir = mkdtempSync(join(tmpdir(), 'template37-inserts-'));
process.env.DATABASE_URL = `file:${join(dir, 'test.db')}`;
execFileSync(resolve('node_modules/.bin/prisma'), ['db', 'push', '--skip-generate'], {env:process.env, stdio:'pipe'});
const windows = [
  { startMs:0, endMs:4000, text:'สมุดทำมือเล่มนี้ใช้กระดาษเหลือจากงานพิมพ์' },
  { startMs:4000, endMs:9000, text:'หน้าปกใช้กระดาษหนา เนื้อในใช้กระดาษบาง' },
  { startMs:9000, endMs:14000, text:'เย็บสันด้วยด้าย แล้วตรวจขอบกระดาษ' },
  { startMs:14000, endMs:18000, text:'เลือกแบบที่เหมาะกับการจดของคุณ' },
];
const briefs = process.env.TEMPLATE37_BRIEFS ? JSON.parse(readFileSync(process.env.TEMPLATE37_BRIEFS, 'utf8')) : [];
const script = windows.map(w => w.text).join('\n');
const baseDraft = { script, mode:'upload', clipUrl:'supplied-local-clip.mp4', stockSource:'external', layerVisibility:{avatar:true,subtitles:false}, voiceId:'local-test-voice',
  headlineHook:{enabled:false,headline:'พาดหัวที่เขียนเอง',preset:'clean'},
  brandSubtitleDefault:{preset:'box-rounded',fontFamily:'Kanit',fontSize:62,verticalPos:78},
  untouched:{keep:true} };
const failures:string[] = [], evidence:unknown[] = [];
function check(name:string, fn:()=>void) { try {fn(); console.log('PASS',name);} catch(e) { failures.push(name+': '+(e as Error).message);console.error('FAIL',name,(e as Error).message); } }
function paint(config:MotionTemplateConfig) {
  const canvas=createCanvas(540,960),ctx=canvas.getContext('2d');
  const text:string[]=[], strokes:{style:string;width:number}[]=[];
  const fill=ctx.fillText.bind(ctx),stroke=ctx.stroke.bind(ctx);
  ctx.fillText=(s,x,y,w)=>{text.push(s);fill(s,x,y,w);};
  ctx.stroke=()=>{strokes.push({style:String(ctx.strokeStyle),width:ctx.lineWidth});stroke();};
  for(const p of [.08,.5,.95]) paintMotionBrollCanvas(canvas as unknown as HTMLCanvasElement,config,p, { look: 2 });
  return {text:[...new Set(text)],strokes};
}
async function main() {
 const {prisma}=await import('../src/lib/prisma');
 try {
  const server=await import('../src/lib/style-community.server');
  const user = await prisma.user.create({data:{id:'template37-local',name:'Local Test',email:'template37@example.test',plan:'PRO',subStatus:'active',stripeSubscriptionId:'sub_local_only',planExpiresAt:new Date('2099-01-01'),role:'ADMIN'}});
  const {resolveMcpStyleForQuote} = await import('../src/lib/mcp/style-community-job.server');
  await server.ensureFoundingStyleCommunitySeeded();
  for(const item of catalog) {
   const data={kind:item.kind,subKind:item.subKind,status:'published',version:item.version,thaiTitle:item.thaiTitle,tagline:item.tagline,accessTier:item.accessTier,resourceBadge:item.resourceBadge,hasExternalProviderCost:item.hasExternalProviderCost,presentationMode:item.presentationMode,
    techniquesJson:JSON.stringify(item.techniques),contentCategoriesJson:JSON.stringify(item.contentCategories),fitTagsJson:JSON.stringify(item.fitTags),recipeJson:JSON.stringify(item.recipe),anatomyJson:JSON.stringify(item.anatomy),starterScriptBlueprintJson:JSON.stringify(item.starterScriptBlueprint),previewVideoUrl:item.previewVideoUrl,previewPosterUrl:item.previewPosterUrl};
   await prisma.styleCommunityItem.upsert({where:{slug:item.slug},create:{slug:item.slug,...data},update:data});
  }
  for(const item of catalog.filter(i=>i.kind==='motion_insert')) {
   const project=await prisma.editorProject.create({data:{userId:'template37-local',draftJson:JSON.stringify(baseDraft)}});
   await server.applyStyleCommunityItemToProject({userId:'template37-local',slug:item.slug,projectId:project.id,targetWindowIndex:1});
   const row=await prisma.editorProject.findUniqueOrThrow({where:{id:project.id}}),draft=JSON.parse(row.draftJson!);
   const quote=await resolveMcpStyleForQuote({user,effectivePlan:'PRO',input:{insertSlug:item.slug,insertWindowIndex:1,script},explicitBrollSource:false,hasPresenter:false,hasStoryFootage:false,now:new Date(),toolName:'prepare_video_job'});
   check(item.slug+' MCP quote parity',()=>{
    assert.ok(!('error' in quote));
    if('insertWindowOverrides' in quote && quote.insertWindowOverrides) {
     const mcp=writePickedInsertsFromScript(quote.insertWindowOverrides,windows);
     const web=writePickedInsertsFromScript(normalizeStyleCommunityWindowOverrides(draft.styleCommunityWindowOverrides),windows);
     assert.deepEqual(mcp,web);
    } else if(item.recipe.insertKind==='motion_broll') assert.fail('MCP motion insert missing');
    if(item.recipe.insertKind==='headline_hook') assert.ok('headlineInsertConfig' in quote && quote.headlineInsertConfig?.headline==='');
    if(item.recipe.insertKind==='stat_card') assert.ok('statCardInsert' in quote && quote.statCardInsert);
    if(item.recipe.insertKind==='subtitle_style') assert.ok('subtitleInsertPreset' in quote && quote.subtitleInsertPreset);
   });
   check(item.slug+' layer isolation',()=>{
    for(const field of ['script','mode','clipUrl','stockSource','layerVisibility','voiceId','untouched']) assert.deepEqual(draft[field],baseDraft[field as keyof typeof baseDraft]);
    if(item.recipe.insertKind!=='headline_hook') assert.deepEqual(draft.headlineHook,baseDraft.headlineHook);
   });
   if(item.recipe.insertKind==='motion_broll') {
    const overrides=normalizeStyleCommunityWindowOverrides(draft.styleCommunityWindowOverrides)!;
    const planned=writePickedInsertsFromScript(overrides,windows)!;
    check(item.slug+' fresh script',()=>{
     assert.equal(planned['1'].motionTemplate.props?.copySource,'script');
     const drawn=paint(planned['1'].motionTemplate);
     const thai=drawn.text.filter(t=>/[ก-๙]/.test(t));
     const squash=(s:string)=>s.replace(/^\d+\.\s*/u,'').replace(/[\s….,◆✦•]+/gu,'');
     for(const text of thai) assert.ok(squash(script).includes(squash(text)),`not in script: ${text}`);
     assert.equal(planned['1'].motionTemplate.templateId,item.recipe.motionTemplate.templateId);
     const bg=windows.map(w=>({src:'supplied-footage.mp4',start:w.startMs/1000,end:w.endMs/1000}));
     const out=applyStyleCommunityWindowOverridesToBgVideos(bg,planned);
     assert.deepEqual(out[0],bg[0]);assert.deepEqual(out[2],bg[2]);
    });
    check(item.slug+' partial edit clears remaining sample',()=>{
     const edited=structuredClone(overrides); const config=edited['1'].motionTemplate;
     config.props={...config.props,title:'หัวข้อที่ผู้ใช้พิมพ์เอง'};config.title='หัวข้อที่ผู้ใช้พิมพ์เอง';
     config.brandCi={...config.brandCi,accentColor:'#123456'};
     const filled=writePickedInsertsFromScript(edited,windows)!['1'].motionTemplate;
     assert.equal(filled.props?.title,'หัวข้อที่ผู้ใช้พิมพ์เอง');assert.equal(filled.brandCi?.accentColor,'#123456');
     assert.ok(!JSON.stringify(filled.props).includes(item.recipe.motionTemplate.props.subtitle || '__no_sample__'));
     assert.equal(filled.props?.copySource,'script');
    });
    check(item.slug+' manual visual settings and individual copy edits',()=>{
     for(const field of ['headerText','title','subtitle','badgeText','leftText','rightText','items','stackLabels','codeLines'] as const) {
      const edited=structuredClone(overrides), cfg=edited['1'].motionTemplate;
      const value=['items','stackLabels','codeLines'].includes(field)?['ข้อความที่เขียนเอง']: 'ข้อความที่เขียนเอง';
      (cfg.props as Record<string,unknown>)[field]=value;
      cfg.props={...cfg.props,backgroundVariant:'cream-dots',boardStyle:'script-table',mascot:'ai-bot'};
      cfg.brandCi={...cfg.brandCi,fontFamily:'Sarabun',backgroundColor:'#223344'};
      const filled=writePickedInsertsFromScript(edited,windows)!['1'].motionTemplate;
      assert.deepEqual(filled.props?.[field],value);
      assert.equal(filled.props?.backgroundVariant,'cream-dots');assert.equal(filled.props?.boardStyle,'script-table');
      assert.equal(filled.props?.mascot,'ai-bot');assert.equal(filled.brandCi?.fontFamily,'Sarabun');
      assert.equal(filled.brandCi?.backgroundColor,'#223344');
      if(field!=='title') assert.ok(!JSON.stringify(filled.props).includes(item.recipe.motionTemplate.props.title));
      const silent=writePickedInsertsFromScript(edited,[windows[0],{text:''}])!['1'].motionTemplate;
      assert.deepEqual(silent.props?.[field],value);
      if(field!=='title') assert.equal(silent.props?.title,undefined);
     }
    });
    check(item.slug+' silent window never borrows next narration',()=>assert.equal(writePickedInsertsFromScript(overrides,[windows[0],{text:''},windows[2]]),undefined));
    const brief = briefs.find((b:{slug:string})=>b.slug===item.slug);
    const briefPlan = brief ? writePickedInsertsFromScript(overrides,[windows[0],{text:brief.spoken}])!['1'].motionTemplate : undefined;
    if(briefPlan) check(item.slug+' supplied fresh brief',()=>{
     assert.equal(briefPlan.copySource,'script');
     const drawn = paint(briefPlan).text.join('').replace(/\s/gu,'');
     for (const quantity of motionQuantities(brief.spoken))
      assert.ok(drawn.includes(quantity[0].replace(/\s/gu,'')), `missing rendered quantity ${quantity[0]}: ${drawn}`);
    });
    evidence.push({slug:item.slug,planned:planned['1']?.motionTemplate,drawn:paint(planned['1'].motionTemplate).text,briefPlan,briefDrawn:briefPlan?paint(briefPlan).text:undefined});
   } else {
    check(item.slug+' actual layer payload',()=>{
     if(item.recipe.insertKind==='headline_hook') assert.equal(draft.headlineHook.headline,baseDraft.headlineHook.headline);
     if(item.recipe.insertKind==='stat_card') {assert.equal(draft.brandSubtitleDefault.statCards,true);assert.equal(extractStatCalloutFromText(script),null);}
     if(item.recipe.insertKind==='subtitle_style') assert.equal(draft.brandSubtitleDefault.preset,'karaoke-box');
    }); evidence.push({slug:item.slug,draft});
   }
  }
  for(const item of catalog.filter(i=>i.kind==='clip_style')) {
   const snapshot=JSON.stringify({schemaVersion:1,itemSlug:item.slug,itemKind:item.kind,version:item.version,accessTier:item.accessTier,useBrandColorsOverride:false,recipe:item.recipe,appliedAt:'2026-12-13T00:00:00.000Z'});
   const card=styleMotionCardFromSnapshotJson(snapshot),placed=placeStyleMotionCard({card,windows,headlineEndMs:3500});
   check(item.slug+' automatic featured selection',()=>{
    if(item.recipe.brollStrategy==='motion_heavy') assert.equal(card,null);
    if(card) assert.ok(item.recipe.featuredMotionTemplateIds.includes(card.templateId));
    assert.ok(!placed?.['0']&&!placed?.['3']);
   });evidence.push({slug:item.slug,card,placed});
  }
  for(const themeId of ['doodle-explainer','cue-step-board','hyperframe-kinetic'] as const) check(themeId+' denied CTA remains a denial',()=>{
    const cfg=planMotionSceneForWindow({themeId,windowIndex:1,totalWindows:3,spokenText:'อย่าพิมพ์คำว่า พร้อม ในช่องนี้'});
    assert.equal(cfg.rightText,undefined);assert.ok(!cfg.templateId.includes('price-slash'));
  });
  const pixza=catalog.find(i=>i.slug==='clip-pixza-bio-shop-promo');
  check('Pixza keeps motion mode and uses safe fallback for a neutral script',()=>{
    const cfg=planMotionSceneForWindow({themeId:'apple-bento-glass',allowedTemplateIds:pixza.recipe.featuredMotionTemplateIds,windowIndex:1,totalWindows:3,spokenText:windows[1].text});
    assert.equal(cfg.templateId,'bento.feature-matrix');
    assert.equal(pixza.recipe.brollStrategy,'motion_heavy');
    const reduction=planMotionSceneForWindow({themeId:'apple-bento-glass',allowedTemplateIds:pixza.recipe.featuredMotionTemplateIds,windowIndex:1,totalWindows:3,spokenText:'ลดเวลาจาก 20 นาที เหลือ 5 นาที'});
    assert.equal(reduction.templateId,'bento.pricing-verdict');
  });
  for(const [text,value] of [
    ['ใช้เวลา 10–20 นาที','10–20 นาที'], ['ราคาอยู่ที่ 1.5 ล้านบาท','1.5 ล้านบาท'],
    ['อุณหภูมิลดลง -5 องศา','-5 องศา'], ['อ่านไปแล้วสี่สิบหน้า','สี่สิบหน้า'],
    ['เหลืออีกสิบห้านาที','สิบห้านาที'],
  ]) check('whole metric '+text,()=>{
    const cfg=planMotionSceneForWindow({themeId:'hyperframe-kinetic',templateId:'hyperframe.kinetic-stat',windowIndex:1,totalWindows:3,spokenText:text});
    assert.equal(cfg.badgeText,value);
  });
  check('comparative labels retain complete spoken prices',()=>{
    const cfg=planMotionSceneForWindow({themeId:'apple-bento-glass',templateId:'bento.pricing-verdict',windowIndex:1,totalWindows:3,spokenText:'ราคาเดิมห้าร้อยเก้าสิบบาท ตอนนี้เหลือสี่ร้อยเก้าสิบบาท'});
    assert.equal(cfg.leftText,'ราคาเดิมห้าร้อยเก้าสิบบาท');
    assert.equal(cfg.rightText,'ตอนนี้เหลือสี่ร้อยเก้าสิบบาท');
  });
  for(const text of ['ไม่ลดราคาจาก 200 บาท เหลือ 100 บาท','ถ้าลดเวลาจาก 20 นาที เหลือ 5 นาที','ยอดขายอาจเพิ่มขึ้น 35%','อุณหภูมิลดลง -5 องศา','ราคาอยู่ที่ 1.5 ล้านบาท','ใช้เวลา 10–20 นาที']) {
   check('numeric/conditional scope '+text,()=>{
    const cfg=planMotionSceneForWindow({themeId:'apple-bento-glass',windowIndex:1,totalWindows:3,spokenText:text});
    assert.notEqual(cfg.templateId,'bento.pricing-verdict');
    if(cfg.badgeText) assert.ok(!['5','5 บาท','20 นาที','35%'].includes(cfg.badgeText),`stripped scope ${cfg.badgeText}`);
    assert.ok(cfg.props?.subtitle?.startsWith(text));
   });
  }
  for(const templateId of ['bento.pricing-verdict','doodle.before-after-split','hyperframe.kinetic-stat','paper.evidence-dossier'] as const) check(templateId+' no unsupported verdict/gauge',()=>{
   const cfg=planMotionSceneForWindow({themeId:templateId.startsWith('bento')?'apple-bento-glass':templateId.startsWith('doodle')?'doodle-explainer':templateId.startsWith('paper')?'paper-cutout-doc':'hyperframe-kinetic',templateId,windowIndex:1,totalWindows:3,spokenText:'หน้าปกใช้กระดาษหนา เนื้อในใช้กระดาษบาง'});
   const drawn=paint(cfg);
   assert.ok(!drawn.strokes.some(s=>s.style==='rgba(239, 68, 68, 0.88)'||s.width===7||s.width===12||s.width===4.5),'unsupported strike/cross/gauge');
  });
 } finally { await prisma.$disconnect(); rmSync(dir,{recursive:true,force:true}); }
 if(process.env.TEMPLATE37_EVIDENCE) writeFileSync(process.env.TEMPLATE37_EVIDENCE,JSON.stringify({catalogPath,failures,evidence},null,2));
 if(failures.length) {console.error(`${failures.length} failures`);process.exitCode=1;}
}
void main();
