import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { build } from 'esbuild';
import puppeteer from 'puppeteer';
import { trimPhraseAtWordBoundary } from '../src/lib/motion-broll-catalog';
import { motionTextBoundaries } from '../src/lib/motion-text';

async function main() {
  for (const phrase of [
    'จากคนที่วาดแผนที่ให้คนอื่นเดินทาง',
    'ลองมองเมืองจำลองจากด้านบน',
    'ถ้ากราฟบอกว่ายอดขายเพิ่มขึ้น',
    'ยังไม่รับประกันผลตอบแทน',
  ]) assert.equal(trimPhraseAtWordBoundary(phrase, 18), phrase);
  for (const text of ['ราคา 12,500.50 บาท', 'ใช้เวลา 45 วินาที', 'รายรับ 10,000 บาท', 'ราคา ๕๙๐ บาท']) {
    const value = text.slice(text.indexOf(' ') + 1);
    for (const edge of motionTextBoundaries(text)) {
      assert.ok(edge <= text.indexOf(value), `splits quantity: ${text.slice(0, edge)} | ${text.slice(edge)}`);
    }
  }
  assert.equal(trimPhraseAtWordBoundary('ยังไม่รับประกันผลตอบแทน ต้องศึกษาข้อมูลก่อน', 18), 'ยังไม่รับประกันผลตอบแทน');
  if (process.argv[2]) {
    const briefs = JSON.parse(readFileSync(process.argv[2], 'utf8')) as {slug:string;script:string}[];
    assert.equal(briefs.length, 37);
    for (const {slug,script} of briefs) for (const budget of [22,26,46]) {
      const title=trimPhraseAtWordBoundary(script,budget);
      assert.ok(script.startsWith(title), `${slug}: source changed`);
      assert.ok(title===script || /\s/u.test(script[title.length]), `${slug}: incomplete phrase ${title}`);
    }
    console.log('PASS 37 brief title checks at 3 budgets');
  }
  const bundle = await build({stdin:{contents:`
    import { planMotionSceneForWindow } from './src/lib/motion-broll-catalog';
    import { paintMotionBrollCanvas } from './src/remotion/MotionBrollScene';
    window.motion = {planMotionSceneForWindow, paintMotionBrollCanvas};
  `,resolveDir:process.cwd(),loader:'tsx'},bundle:true,write:false,format:'iife',platform:'browser',logLevel:'silent'});
  const chrome='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  const browser=await puppeteer.launch({headless:true,...(existsSync(chrome)?{executablePath:chrome}:{})});
  try {
    const page=await browser.newPage();
    await page.setContent('<canvas width="1080" height="1920"></canvas>');
    await page.addScriptTag({content:bundle.outputFiles[0].text});
    for(const weight of [400,600,700]) {
      const data=readFileSync(`src/remotion/fonts/kanit/kanit-thai-${weight}-normal.woff2`).toString('base64');
      await page.evaluate(async({data,weight})=>{
        const face=new FontFace('Kanit',`url(data:font/woff2;base64,${data})`,{weight:String(weight)});
        document.fonts.add(await face.load());
      },{data,weight});
    }
    const results=await page.evaluate(()=>{
      const {planMotionSceneForWindow:plan,paintMotionBrollCanvas:paint}=(window as any).motion;
      const cases=[
        {name:'biography',text:'จากคนที่วาดแผนที่ให้คนอื่นเดินทาง วันหนึ่งเขาเก็บสมุดใส่กระเป๋า แล้วออกเดินทางเอง',id:'bento.era-versus-card',direction:'archive',term:'เดินทาง'},
        {name:'avatar',text:'ถ้ากราฟบอกว่ายอดขายเพิ่มขึ้น 20% ให้ดูด้วยว่าเทียบกับเดือนไหน',id:'bento.glass-metrics',term:'ยอดขาย'},
        {name:'world-history',text:'ลองมองเมืองจำลองจากด้านบน จะเห็นท่าเรืออยู่ข้างตลาด ส่วนกำแพงโอบเมืองอีกด้านไว้',id:'paper.chronicle-timeline',direction:'archive',term:'ด้านบน'},
        {name:'streetfood',text:'เดินตามกลิ่นหอมเข้าไปในซอย จะเห็นมือค่อย ๆ พับแป้ง ก่อนเปิดถาดให้ดูขนมสีทอง',id:'doodle.hook-character',direction:'illustrated',term:'กลิ่นหอม'},
      ];
      return cases.map(f=>{
        const config=plan({themeId:'apple-bento-glass',templateId:f.id,spokenText:f.text,windowIndex:0,totalWindows:1,brandCi:{fontFamily:'Kanit',...(f.direction?{direction:f.direction}:{})}});
        const saved=JSON.stringify(config);
        const canvas=document.querySelector('canvas')!;
        const ctx=canvas.getContext('2d')!;
        const draws:any[]=[];
        const original=ctx.fillText.bind(ctx);
        ctx.fillText=(text,x,y,max)=>{const size=Number(ctx.font.match(/([\d.]+)px/)?.[1]);const width=ctx.measureText(text).width;const scale=ctx.getTransform().a;draws.push({text,width,max,font:ctx.font,x,y,phoneSize:size*scale*375/1080*(max?Math.min(1,max/width):1)});original(text,x,y,max);};
        paint(canvas,config,.7,{suppressTopHeader:true});
        ctx.fillText=original;
        return {name:f.name,term:f.term,title:config.props.title,draws,unchanged:JSON.stringify(config)===saved};
      });
    });
    console.log(JSON.stringify(results,null,2));
    const errors:string[]=[];
    for(const r of results) {
      assert.ok(r.unchanged, `${r.name}: painter mutated authored props`);
      for(const d of r.draws) {
        assert.ok(d.phoneSize >= 15.9, `${r.name}: small phone text ${JSON.stringify(d)}`);
        assert.ok((d.max ?? d.width) <= 448, `${r.name}: text wider than card ${JSON.stringify(d)}`);
      }
      if(!r.title.includes(r.term)) errors.push(`${r.name}: incomplete title ${r.title}`);
      if(!r.draws.some(d=>d.text.includes(r.term))) errors.push(`${r.name}: split ${r.term}: ${r.draws.map(d=>d.text).join(' | ')}`);
    }
    assert.deepEqual(errors,[]);
    console.log('PASS actual Chromium painter, bundled Kanit, four phrase regressions, phone legibility, width and immutable source');
  } finally {await browser.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1});
