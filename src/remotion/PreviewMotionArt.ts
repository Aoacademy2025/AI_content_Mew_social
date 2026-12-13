import type { MotionBrandCi } from "../lib/motion-broll-catalog";
import { mixFrameColor as mix } from "../lib/motion-frames";

// Context supplies a missing noun, never a missing instruction or an outcome.
// Only use unambiguous, positive source clauses; no title or catalog sample copy.
const uncertain = /ไม่|อย่า(?!ง)|ห้าม|แทนที่จะ|ยกเว้น|ปราศจาก|ไร้|ถ้า|หาก|สมมติ|เปรียบ|เหมือน|หรือ|ไหม|\?|\b(?:no|not|without|never|if)\b/i;
export function previewMotionSubject(direction: MotionBrandCi["direction"], text: string, context: readonly string[] = []) {
  if (direction !== "editorial" && direction !== "product") return;
  const s = text.replace(/\s|ๆ/gu, "");
  // A forecast question shows a neutral sun/cloud inspection, never falling rain.
  if (/^(?:ดู|เช็ก|ตรวจ)(?:ว่า)?ฝนจะตก(?:ไหม|หรือเปล่า)\??$/.test(s)) return "weather-question";
  if (uncertain.test(s)) return;
  const safe = context.filter(c => !uncertain.test(c)).join(" ");
  const air = /(?:รุ่น|ดู|ซ่อม|ล้าง)แอร์|เครื่องปรับอากาศ/.test(s + " " + safe)
    && !/เครื่องพิมพ์|เครื่องซักผ้า|ตู้เย็น/.test(s + " " + safe);
  const cake = /ขนมครก/.test(s + " " + safe) && !/แพนเค้ก|วาฟเฟิล|ทาโกะยากิ/.test(s + " " + safe);
  const shop = /หน้าร้าน|สินค้า/.test(s + " " + safe) && !/เอกสาร|หนังสือ|รูปภาพ/.test(s);
  if (/ข้าม.*(?:อีก|คนละ)ฝั่ง.*(?:ถึง|เป็น)สวน(?:แล้ว|สาธารณะ|$)/.test(s) && /สะพาน/.test(s + " " + safe)) return "park-bank";
  if (air && /เตรียม.*(?:สาม|3)อย่าง/.test(s)
    && /รุ่น/.test(safe) && /(?:ถ่ายรูป|ถ่ายภาพ).*(?:แผ่นกรอง|ไส้กรอง)/.test(safe) && /เริ่ม.*อาการ/.test(safe)) return "ac-checklist";
  if (/(?:จด|บันทึก)รุ่น(?:แอร์|เครื่องปรับอากาศ)/.test(s)) return "ac-model";
  if (/(?:ถ่ายรูป|ถ่ายภาพ)(?:แผ่นกรอง|ไส้กรอง)/.test(s)) return "filter-photo";
  if (air && /(?:บอก|แจ้ง)ช่าง.*เริ่ม.*อาการ/.test(s)) return "ac-onset";
  if (cake && /ตลาด/.test(s) && /กะทิ|มะพร้าว/.test(s)) return "cake-market";
  if (cake && /เทแป้ง(?:ลง|ใส่)เบ้า/.test(s)) return "cake-pour";
  if (cake && /รอ.*ขอบกรอบ/.test(s)) return "cake-crisp";
  if (/แคะขนมครก(?:ใส่|ลง)กล่อง/.test(s)) return "cake-serve";
  if (direction === "product") {
    if (/จัดหน้าร้าน/.test(s)) return "storefront";
    if (/วางสินค้า.*(?:ข้างบน|ด้านบน|บนสุด)/.test(s)) return "store-top";
    if (shop && /แยกหมวด/.test(s) && /หน้าเดียว/.test(s)) return "store-categories";
  }
  if (/(?:เดินเท้า|คนเดิน|เดินไป).*ถึงหน้าสถานี/.test(s)) return "station-walk";
  if (/ก่อนออกจากบ้าน.*เช็ก(?:สาม|3)อย่าง/.test(s)
    && context.some(c => /^(?:ดู|เช็ก|ตรวจ)(?:ว่า)?ฝนจะตก(?:ไหม|หรือเปล่า)$/.test(c.replace(/\s/g,"")))
    && /(?:เช็ก|ตรวจ)รอบรถ/.test(safe) && /หยิบร่ม/.test(safe)) return "departure-checklist";
  if (/(?:เช็ก|ตรวจ)(?:ตาราง|รอบ)รถ(?:โดยสาร|เมล์|ประจำทาง)?$/.test(s)) return "bus-schedule";
  if (/หยิบร่ม(?:ติดมือ|ติดตัว|ไป|$)/.test(s)) return "umbrella";
}

type Subject = NonNullable<ReturnType<typeof previewMotionSubject>>;
type Colors = { paper: string; primary: string; accent: string; ink: string };

// All poses are pure functions of progress. Blank cells and icon-only notes
// deliberately avoid manufacturing model numbers, dates, times or shop claims.
export function paintPreviewMotion(ctx: CanvasRenderingContext2D, subject: Subject, p: number, colors: Colors) {
  const { paper, primary, accent, ink } = colors;
  const t = (a = .08, b = .9) => { const v = Math.max(0, Math.min(1, (p-a)/(b-a))); return v*v*(3-2*v); };
  const muted = mix(paper, ink, .18), surface = mix(paper, primary, .09);
  function rect(c: string, x: number, y: number, w: number, h: number, r = 0) {
    ctx.fillStyle = c; ctx.beginPath(); ctx.roundRect(x,y,w,h,r); ctx.fill();
  }
  function oval(c: string, x: number, y: number, rx: number, ry = rx) {
    ctx.fillStyle = c; ctx.beginPath(); ctx.ellipse(x,y,rx,ry,0,0,2*Math.PI); ctx.fill();
  }
  function line(c: string, w: number, ...points: number[]) {
    ctx.beginPath(); ctx.moveTo(points[0],points[1]);
    for (let i=2;i<points.length;i+=2) ctx.lineTo(points[i],points[i+1]);
    ctx.strokeStyle=c; ctx.lineWidth=w; ctx.stroke();
  }
  function person(x: number,y: number,step: number) {
    oval(ink,x,y-60,12); line(ink,7,x,y-44,x,y-17);
    line(ink,6,x-15,y-25,x,y-38,x+17,y-24);
    line(ink,6,x-13*step,y,x,y-17,x+13*step,y);
  }
  function ac(x: number,y: number,w: number) {
    rect(ink,x,y,w,w*.32,9); rect(paper,x+4,y+4,w-8,w*.32-8,6);
    for(let i=0;i<3;i++) line(muted,2,x+12,y+w*.15+i*6,x+w-12,y+w*.15+i*6);
    rect(accent,x+w-27,y+10,12,4,2);
    rect(muted,x+13,y+9,27,6,2);
  }
  function filter(x: number,y: number,w: number,h: number) {
    rect(ink,x,y,w,h,5); rect(paper,x+5,y+5,w-10,h-10,2);
    for(let dx=10;dx<w-7;dx+=9) line(primary,2,x+dx,y+7,x+dx,y+h-7);
    for(let dy=12;dy<h-7;dy+=12) line(muted,1,x+7,y+dy,x+w-7,y+dy);
  }
  function camera(x: number,y: number,w: number) {
    rect(primary,x,y,w,w*.65,8); rect(primary,x+w*.15,y-9,w*.28,12,3);
    oval(paper,x+w*.57,y+w*.32,w*.22); oval(accent,x+w*.57,y+w*.32,w*.13);
    oval(paper,x+w*.17,y+10,3);
  }
  function note(x: number,y: number,w: number) {
    rect(ink,x,y,w,w*1.1,7); rect(paper,x+4,y+4,w-8,w*1.1-8,5);
    for(let i=0;i<3;i++) line(muted,3,x+13,y+24+i*17,x+w-13,y+24+i*17);
    const px=x+18+(w-34)*t(), py=y+w*.83;
    line(accent,4,x+15,py,px,py); line(primary,7,px,py,px+20,py-28);
  }
  function bus(x: number,y: number,w: number) {
    rect(primary,x,y,w,w*.5,9);
    for(let i=0;i<4;i++) rect(paper,x+8+i*(w-16)/4,y+8,(w-26)/4,w*.2,3);
    for(const dx of [w*.2,w*.8]) { oval(ink,x+dx,y+w*.5,w*.09); oval(paper,x+dx,y+w*.5,w*.04); }
    line(accent,4,x+8,y+w*.37,x+w-8,y+w*.37);
  }
  function umbrella(x: number,y: number,scale=1) {
    ctx.save(); ctx.translate(x,y); ctx.scale(scale,scale);
    // Closed canopy: taking an umbrella does not assert rain or opening it.
    ctx.beginPath(); ctx.moveTo(0,-91); ctx.quadraticCurveTo(-26,-35,-15,16);
    ctx.lineTo(15,16); ctx.quadraticCurveTo(26,-35,0,-91); ctx.fillStyle=accent; ctx.fill();
    line(primary,3,0,-91,0,16); line(ink,4,0,16,0,53);
    ctx.beginPath(); ctx.arc(10,53,10,0,Math.PI); ctx.strokeStyle=ink; ctx.lineWidth=4; ctx.stroke();
    rect(primary,-17,0,34,8,3); ctx.restore();
  }
  function weather(x: number,y: number) {
    oval(accent,x-20,y-15,29);
    for(let i=0;i<8;i++) { const a=i*Math.PI/4; line(accent,3,x-20+36*Math.cos(a),y-15+36*Math.sin(a),x-20+43*Math.cos(a),y-15+43*Math.sin(a)); }
    for(const [dx,dy,r] of [[-15,10,21],[11,0,29],[35,14,19]]) oval(primary,x+dx,y+dy,r);
    rect(primary,x-15,y+10,51,23,8);
  }
  oval(muted,270,506,209,12);
  if (subject === "park-bank") {
    rect(surface,30,215,480,277,25);
    rect(mix(accent,paper,.55),30,345,480,104,12);
    for(let i=0;i<7;i++) line(paper,3,45+i*68,375+(i%2)*35,78+i*68,375+(i%2)*35);
    for(const x of [287,365,444]) {
      oval(primary,x,277,28,40); line(ink,4,x,280,x,329);
      line(ink,3,x,306,x-17,290);
    }
    line(muted,24,130,481,130,327,236,327);
    rect(paper,108,339,44,113,3);
    for(const x of [108,152]) line(ink,4,x,330,x,453);
    for(let y=344;y<450;y+=16) line(muted,3,111,y,149,y);
    const progress=t();
    const x=progress<.65?130:130+106*(progress-.65)/.35;
    const y=progress<.65?477-150*progress/.65:327;
    person(x,y,.5+.5*Math.sin(p*20)); return;
  }
  if (subject.startsWith("ac-") || subject === "filter-photo") {
    if (subject === "ac-checklist") {
      ac(95,204,350);
      for(let i=0;i<3;i++) { rect(surface,54+i*153,355,132,124,12); rect(accent,54+i*153,355,132*t(.05+i*.18,.38+i*.18),5,2); }
      note(86,374,56); camera(234,389,72); note(392,374,56);
      // Onset note uses a starting point and open timeline, not a clock time.
      line(primary,3,402,465,442,465); oval(accent,404,465,5);
    } else if(subject === "ac-model") {
      ac(64,230,315); note(342,349,112);
      rect(accent,83,258,65,21,3); rect(paper,88,263,55,11,2);
      line(accent,3,115,282,115,427,327,427);
      line(accent,3,317,418,327,427,317,436);
    } else if(subject === "filter-photo") {
      filter(108,222,169,221); camera(302,356,142);
      // Frame brackets focus on the filter; no fabricated photo or model label.
      const inset=12*t();
      for(const side of [-1,1]) { const x=193+side*(103-inset);
        line(accent,4,x-side*23,208,x,208,x,238);
        line(accent,4,x-side*23,457,x,457,x,427); }
      ctx.globalAlpha=.15+.65*t(); line(accent,2,302,375,277,269); line(accent,2,302,430,277,410); ctx.globalAlpha=1;
    } else {
      ac(75,207,200); note(211,300,142);
      rect(primary,378,251,91,71,18);
      line(primary,13,398,315,387,335,422,317);
      for(let i=0;i<3;i++) oval(paper,398+i*24,284,4);
      // A wrench identifies the technician without implying a diagnosis.
      line(accent,9,409,374,437,346);
      ctx.beginPath(); ctx.arc(443,339,13,-.2,Math.PI*1.65); ctx.strokeStyle=accent; ctx.lineWidth=6; ctx.stroke();
      line(accent,4,103,465,432,465); oval(accent,123,465,9);
      for(let i=1;i<6;i++) line(muted,3,123+i*48,455,123+i*48,475);
      line(primary,5,123,444,123,415); oval(primary,123,404,12);
    }
    return;
  }
  if(subject.startsWith("cake-")) {
    const cream="#FFF2CA", rim="#C88539";
    function cake(x:number,y:number,brown:number) {
      oval(mix(cream,rim,brown),x,y,24,15); oval(cream,x,y-2,18,10);
    }
    if(subject === "cake-market") {
      for(let i=0;i<8;i++) rect(i%2?paper:accent,65+i*51,200,51,61,8);
      for(const x of [77,457]) line(primary,9,x,259,x,488);
      rect(primary,64,415,408,32,6); rect(surface,77,447,380,43,4);
      oval(rim,180,365,51,41); oval(cream,180,355,43,31); oval(paper,180,354,31,22);
      rect(ink,271,361,135,41,10);
      for(let i=0;i<3;i++) cake(294+i*43,369,.8);
      for(let i=0;i<3;i++) {
        const x=200+i*32, y=320-19*t();
        ctx.beginPath(); ctx.moveTo(x,y); ctx.bezierCurveTo(x-18,y-14,x+16,y-27,x,y-42);
        ctx.strokeStyle=mix(accent,paper,.45); ctx.lineWidth=3; ctx.stroke();
      }
    } else {
      const serving=subject==="cake-serve";
      rect(primary,73,313,serving?252:394,157,25);
      rect(ink,82,322,serving?234:376,133,20);
      for(let row=0;row<2;row++) for(let col=0;col<4;col++) {
        const x=serving?115+col*55:170+col*74, y=355+row*65;
        oval(muted,x,y,29,19);
        const fill=subject==="cake-pour"?t(.08+col*.09+row*.2,.28+col*.09+row*.2):1;
        if(fill>0) { ctx.save(); ctx.translate(x,y); ctx.scale(fill,fill); cake(0,0,subject==="cake-crisp"?t():subject==="cake-pour"?0:.85); ctx.restore(); }
      }
      if(subject==="cake-pour") {
        const x=170+222*t();
        // Tilt the jug so the stream leaves its lip, not its closed base.
        const angle=.75, lipX=32, lipY=-27;
        ctx.save(); ctx.translate(x-(lipX*Math.cos(angle)-lipY*Math.sin(angle)),242);
        ctx.rotate(angle);
        rect(primary,-36,-33,71,73,10); rect(cream,-31,-28,61,63,7);
        line(rim,4,-25,-24,23,-24);
        ctx.beginPath(); ctx.arc(-35,1,16,Math.PI/2,Math.PI*1.5); ctx.strokeStyle=primary; ctx.lineWidth=5; ctx.stroke();
        ctx.restore();
        line(cream,8,x,242+lipX*Math.sin(angle)+lipY*Math.cos(angle),x,331); oval(cream,x,335,10,4);
      } else if(subject==="cake-crisp") {
        for(let i=0;i<3;i++) line(muted,3,182+i*71,291-17*t(),174+i*71,273-17*t());
        // A close-up rim sample makes the browning visible at phone scale.
        oval(mix(cream,rim,t()),270,248,62,36); oval(cream,270,244,49,25);
      } else {
        rect(rim,346,386,136,91,10); rect(cream,354,396,120,68,7);
        const v=t(.12,.84), x=280+122*v, y=355+67*v-95*Math.sin(v*Math.PI);
        // Vacate the source mold as the same cake travels to the open tray.
        oval(muted,280,355,29,19); oval(ink,280,355,23,14);
        line(primary,8,x+7,y+7,x+75,y-69); oval(muted,x,y+7,27,12); cake(x,y,.95);
        line(paper,3,354,476,474,476);
      }
    }
    return;
  }
  if(subject.startsWith("store")) {
    rect(primary,57,187,426,315,17); rect(paper,65,195,410,299,11);
    for(let i=0;i<8;i++) rect(i%2?surface:accent,66+i*51,196,51,43,6);
    const arranged=subject==="store-categories"?t():0;
    for(let i=0;i<6;i++) {
      const group=i%3, row=Math.floor(i/3);
      // Promote into a reserved top slot; other cards never disappear beneath it.
      if(subject==="store-top" && i===1) continue;
      const col=subject==="store-categories"?Math.floor(i/2)*(1-arranged)+group*arranged:group;
      const displayRow=subject==="store-categories"?(i%2)*(1-arranged)+row*arranged:row;
      const x=93+col*119, startY=270+displayRow*104;
      const y=subject==="store-top" && i===4?startY-109*t():startY;
      rect(surface,x,y,103,83,8);
      // Repeat simple silhouettes consistently; no brand or product claims.
      const c=group===1?accent:primary;
      if(group===0) oval(c,x+51,y+37,20);
      else if(group===1) rect(c,x+31,y+17,40,40,4);
      else { ctx.beginPath();ctx.moveTo(x+27,y+57);ctx.lineTo(x+51,y+15);ctx.lineTo(x+75,y+57);ctx.fillStyle=c;ctx.fill(); }
      line(muted,3,x+24,y+69,x+79,y+69);
      if(subject==="storefront") rect(accent,x,y+80,103*t(.03+i*.08,.4+i*.08),3);
    }
    if(subject==="store-top") {
      line(accent,5,450,447,450,267,439,280); line(accent,5,450,267,461,280);
      rect(accent,200,257,126*t(),5,2);
    }
    if(subject==="store-categories") for(let i=0;i<3;i++) {
      ctx.globalAlpha=arranged; rect(i===1?accent:primary,86+i*119,246,112,9,4);
      line(muted,2,86+i*119,261,86+i*119,467); ctx.globalAlpha=1;
    }
    return;
  }
  if(subject==="station-walk") {
    rect(surface,171,233,313,238,9); rect(primary,155,227,345,24,6);
    rect(primary,269,298,105,173,30); rect(paper,278,308,87,163,24);
    for(const x of [190,399]) rect(mix(accent,paper,.6),x,288,63,82,5);
    // Transit pictogram and pedestrian path, without station or platform names.
    rect(accent,284,251,73,39,6); rect(paper,302,255,37,22,5);
    rect(primary,307,258,27,11,2);
    for(const x of [309,332]) oval(ink,x,275,3);
    line(ink,2,311,279,306,285); line(ink,2,330,279,335,285);
    line(muted,22,63,493,321,493,321,451);
    person(68+250*t(),491-18*t(),.5+.5*Math.sin(p*19)); return;
  }
  if(subject==="departure-checklist") {
    rect(surface,39,275,462,189,18);
    weather(120,353); bus(214,332,108); umbrella(421,361,.77);
    for(let i=0;i<3;i++) rect(accent,68+i*153,448,100*t(.04+i*.18,.36+i*.18),5,2);
    return;
  }
  if(subject==="weather-question") {
    rect(surface,138,209,264,285,24); weather(261,316);
    // Magnifying glass represents checking; the weather remains unresolved.
    ctx.beginPath();ctx.arc(291,382,41,0,Math.PI*2);ctx.strokeStyle=accent;ctx.lineWidth=7;ctx.stroke();
    line(primary,12,320,412,360,453); return;
  }
  if(subject==="bus-schedule") {
    bus(66,374,233); rect(primary,320,219,151,260,12); rect(paper,327,226,137,246,8);
    bus(360,243,66);
    for(let i=0;i<4;i++) { rect(i===Math.min(3,Math.floor(t()*4))?accent:surface,339,308+i*35,113,27,5);
      line(muted,3,351,321+i*35,367,321+i*35);line(primary,3,388,321+i*35,438,321+i*35); }
    return;
  }
  if(subject==="umbrella") {
    const x=249+37*t(), y=367-59*t();
    rect(surface,186,411,111,83,12); umbrella(x,y);
    line(primary,21,436,330,355,349,x+8,y+37);
    oval(mix(paper,accent,.35),x+8,y+37,16,12); return;
  }
}
