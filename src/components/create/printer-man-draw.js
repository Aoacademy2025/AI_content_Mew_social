/**
 * The printer of the waiting page, as the approved design draws and moves him. Copied out of the design's
 * script, not written by hand: the only changes are that each drawing on a page gets its ids from `cfg.id`
 * and that the function is exported. Types are in printer-man-draw.d.ts.
 */
const INK="#0b0b0b",CR="#fff8ee",RED="#FF3D1F",TEAL="#00D5C8",SKIN="#F2B68E",SK2="#DE8E66",HAIR="#2b2a28",GR="#6a655e",WOOD="#E5AF6C",WD2="#B67A3A";
const f=n=>(+n).toFixed(1),lerp=(a,b,t)=>a+(b-a)*t,mix=(p,q,t)=>[lerp(p[0],q[0],t),lerp(p[1],q[1],t)];
const dots=(cx,cy,rx,ry,den,c,D=9,rm=3.6)=>{let s="";const a=.32;for(let i=-26;i<26;i++)for(let j=-26;j<26;j++){const u=(i+(j&1)*.5)*D,v=j*D*.86,x=u*Math.cos(a)-v*Math.sin(a),y=u*Math.sin(a)+v*Math.cos(a);if(Math.abs(x)>rx||Math.abs(y)>ry)continue;const r=rm*Math.max(0,Math.min(1,den(x/rx,y/ry)));if(r>.7)s+=`<circle cx="${f(cx+x)}" cy="${f(cy+y)}" r="${f(r)}"/>`}return `<g fill="${c}">${s}</g>`};
export function drawPrinterMan(svg,cfg){const E=8,me=cfg.id;
 /* the same drawing three times: turquoise plate, cream paper edge, ink */
 const draw=L=>{const art=L==="art",col=L==="edge"?CR:TEAL;
  const s=(d,fill,o={})=>{const w=o.w??5;return art?`<path d="${d}" fill="${fill}" stroke="${INK}" stroke-width="${w}" stroke-linejoin="round" stroke-linecap="round" ${o.a||""}/>`:o.in?"":`<path d="${d}" fill="${col}" stroke="${col}" stroke-width="${w+E*2}" stroke-linejoin="round" ${o.a||""}/>`};
  const l=(d,w,c=INK,o={})=>art?`<path d="${d}" fill="none" stroke="${c}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" ${o.a||""}/>`:"";
  const g=(k,x)=>`<g data-k="${k}">${x}</g>`,only=x=>art?x:"";
  /* a limb: thick line with an ink edge. d is filled in while it moves */
  const ln=(k,c,w,cap="butt",x="")=>`<path data-d="${k}" fill="none" stroke="${c}" stroke-width="${w}" stroke-linecap="${cap}" ${x}/>`;
  const limb=(k,w,fill)=>art?ln(k,INK,w)+ln(k,fill,w-10):ln(k,col,w+E*2);
  const sleeve=k=>art?ln(k+"o",INK,70,"round")+ln(k,INK,70)+ln(k+"o",CR,60,"round")+ln(k,CR,61)+ln(k,RED,60,"butt",'stroke-dasharray="9 15" stroke-dashoffset="-13"')+ln(k+"x",RED,9):ln(k+"o",col,70+E*2,"round")+ln(k,col,70+E*2);
  const cuff=k=>art?`<path data-d="${k}" fill="none" stroke="${INK}" stroke-width="76" stroke-linecap="butt"/><path data-d="${k}i" fill="none" stroke="${CR}" stroke-width="66" stroke-linecap="butt"/>`:`<path data-d="${k}" fill="none" stroke="${col}" stroke-width="${76+E*2}"/>`;
  const caps=(P,w,c)=>art?P.map(p=>`<path d="${p}" fill="none" stroke="${INK}" stroke-width="${w+10}" stroke-linecap="round" stroke-linejoin="round"/>`).join("")+P.map(p=>`<path d="${p}" fill="none" stroke="${c}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`).join(""):P.map(p=>`<path d="${p}" fill="none" stroke="${col}" stroke-width="${w+10+E*2}" stroke-linecap="round" stroke-linejoin="round"/>`).join("");
  const hands={grip:s("M-30,-16 C-32,-30 -16,-34 -8,-27 C-2,-34 10,-33 14,-26 C24,-31 34,-24 32,-10 C36,8 30,26 12,28 L-12,28 C-28,26 -34,6 -30,-16Z",SKIN)+l("M-8,-26 C-10,-16 -10,-8 -7,2",4)+l("M13,-25 C11,-16 11,-8 14,1",4)+l("M-22,14 C-8,20 6,20 16,12",4),
   up:caps(["M-6,-8 C-10,-26 -8,-40 -2,-56"],24,SKIN)+s("M-30,-12 C-30,-24 26,-26 32,-14 C38,-8 38,2 33,5 C38,10 37,20 31,22 C33,32 24,38 12,38 L-18,38 C-32,36 -34,8 -30,-12Z",SKIN)+l("M8,4 L32,5",4)+l("M8,21 L30,22",4)+only(`<path d="M-15,-14 C-16,-24 4,-26 6,-14 Z" fill="${SKIN}"/>`),
   open:caps(["M-14,-8 L-34,-44","M-4,-12 L-12,-60","M9,-12 L14,-60","M18,-6 L38,-46","M16,14 L48,0"],20,SKIN)+only(`<path d="M-24,-8 C-18,-22 20,-24 26,-8 C32,8 28,30 6,34 C-18,34 -30,10 -24,-8Z" fill="${SKIN}"/>`)+l("M-24,-6 C-29,10 -20,33 4,34 C18,33 27,24 28,14",5)+l("M-10,10 C-2,16 8,16 14,8",3.6,SK2),
   /* x=0 is the edge of the board. the palm stands at the edge, the fingers go round the back, the thumb presses on the front: no paper edge round the thumb, so it lies on the board */
   hold:s("M0,-38 C16,-46 40,-40 46,-22 C52,-2 50,24 40,36 C30,46 12,46 0,42Z",SKIN)+l("M2,-19 C12,-21 22,-20 30,-15",3.8)+l("M16,40 C27,36 34,27 35,16",3.6,SK2)+(art?`<path d="M20,12 C6,14 -8,10 -18,3" fill="none" stroke="${INK}" stroke-width="37" stroke-linecap="round" opacity=".16" transform="translate(-5 7)"/>`+caps(["M20,10 C6,12 -8,8 -18,1"],26,SKIN):"")+only(`<path d="M12,-6 L40,-8 L40,26 L12,25 C16,16 16,4 12,-6Z" fill="${SKIN}"/><path d="M-27,-6 C-20,-12 -10,-8 -8,-1 C-12,6 -24,5 -28,1Z" fill="#FBD9BF" stroke="${INK}" stroke-width="3" stroke-linejoin="round"/>`)+l("M8,25 C16,25 22,23 27,19",4),
   scratch:caps(["M-6,-10 L-22,-40","M6,-12 L4,-46","M16,-8 L28,-38"],17,SKIN)+only(`<path d="M-22,-6 C-16,-20 22,-20 26,-4 C30,14 22,30 2,30 C-20,30 -28,10 -22,-6Z" fill="${SKIN}"/>`)+l("M-20,-8 C-28,10 -18,30 2,30 C18,30 28,16 26,-2",5)};
  const hand=(k,h)=>`<g data-k="${k}">${Object.entries(hands).map(([n,x])=>`<g data-h="${n}">${x}</g>`).join("")}</g>`;
  const hatShape="M104,132 L112,58 C140,40 258,38 290,56 L298,132 C262,112 140,112 104,132Z";
  const eyesOpen=l("M170,172 L170,180",20)+l("M232,172 L232,180",20)+only(`<circle cx="173.500" cy="170" r="4.600" fill="${CR}"/><circle cx="235.500" cy="170" r="4.600" fill="${CR}"/>`);
  const eyesHappy=l("M154,182 C158,164 182,164 186,182",7.5)+l("M216,182 C220,164 244,164 248,182",7.5);
  const eyesWink=l("M170,172 L170,180",20)+only(`<circle cx="173.500" cy="170" r="4.600" fill="${CR}"/>`)+l("M216,182 C220,164 244,164 248,182",7.5);
  const m1="M201,234 C216,222 244,226 258,240 C270,250 284,244 288,230 C300,256 278,280 250,275 C228,273 208,264 201,250 C194,264 174,273 152,275 C124,280 102,256 114,230 C118,244 132,250 144,240 C158,226 186,222 201,234Z";
  const head=s("M106,176 C84,170 74,196 86,214 C94,226 108,222 112,212Z",SKIN)+s("M296,176 C318,170 328,196 316,214 C308,226 294,222 290,212Z",SKIN)+l("M96,190 C92,196 94,204 100,206",3.6,SK2)+l("M306,190 C310,196 308,204 302,206",3.6,SK2)
   +s("M116,120 C114,160 98,186 100,226 C104,280 150,312 201,312 C252,312 298,280 302,226 C304,186 288,160 286,120Z",SKIN)
   +only(`<g clip-path="url(#wf-${me})">${dots(201,270,110,60,(x,y)=>y*1.05+Math.abs(x)*.75-.62,SK2,9,3.8)}</g>`)
   +s("M116,118 C100,130 98,156 100,178 C112,182 124,172 124,156 L126,124Z",HAIR,{in:1,w:4})+s("M286,118 C302,130 304,156 302,178 C290,182 278,172 278,156 L276,124Z",HAIR,{in:1,w:4})
   +g("feat",only(dots(136,228,24,18,(x,y)=>1.1-Math.hypot(x,y),RED,8.4,3.7)+dots(266,228,24,18,(x,y)=>1.1-Math.hypot(x,y),RED,8.4,3.7))
     +`<g data-e="open"><g data-k="blink">${eyesOpen}</g></g><g data-e="happy">${eyesHappy}</g><g data-e="wink">${eyesWink}</g>`
     +g("brows",`<g data-k="bl">${l("M150,150 C158,138 178,136 188,145",10,HAIR)}</g><g data-k="br">${l("M214,145 C224,136 244,138 252,150",10,HAIR)}</g>`)
     +`<g data-m="big">${s("M166,254 C176,262 226,262 236,254 C238,300 164,300 166,254Z","#7a1d12",{in:1})}${only(`<path d="M180,283 C190,274 212,274 222,283 C212,293 190,293 180,283Z" fill="#FF7A5C"/>`)}</g><g data-m="small">${s("M180,262 C190,268 212,268 222,262 C220,284 182,284 180,262Z","#7a1d12",{in:1})}</g><g data-m="awk">${l("M176,288 C184,281 190,293 200,286 C210,280 216,292 226,285",6)}</g>`
     +g("tash",s(m1,HAIR,{in:1})+l("M212,238 C226,234 240,238 250,246",3.4,GR)+l("M190,238 C176,234 162,238 152,246",3.4,GR))
     +s("M172,212 C172,188 230,188 230,212 C230,240 172,240 172,212Z","#F29A75",{in:1})+l("M184,206 C187,199 194,197 200,197",5,CR))
   +s(hatShape,CR)+only(`<g clip-path="url(#wh-${me})">${dots(262,82,52,46,(x,y)=>x*.7+y*.5+.1,"#d8c6ab",8,3)}</g>`)
   +s("M96,136 L104,94 C140,74 262,74 298,94 L306,136 C262,112 140,112 96,136Z",CR,{})+l("M112,58 L150,79",4)+l("M290,56 L252,79",4)
   +only(`<g stroke="${INK}" stroke-width="3" stroke-linecap="round" opacity=".75"><path d="M128,104 L166,96M129,113 L160,106M206,92 L248,94M206,101 L240,103"/></g><path d="M176,91 L198,89.500 L199,104 L177,105.500Z" fill="${RED}"/>`)
   +`<g data-x="sweat">${s("M306,150 C296,164 292,174 298,182 C304,190 318,188 320,178 C322,168 312,160 306,150Z","#fff",{w:4})}${l("M303,177 C304,181 308,182 311,181",3.4,TEAL)}</g>`;
  const body=s("M62,640 L70,420 C74,350 116,330 162,322 L240,322 C286,330 328,350 332,420 L340,640Z",CR)
   +only(`<g clip-path="url(#wb-${me})" stroke="${RED}" stroke-width="9">${[350,374,398,422,446,470].map(y=>`<path d="M50,${y+8} Q201,${y-10} 352,${y+8}" fill="none"/>`).join("")}</g>`)
   +l("M150,326 L142,404",15,INK)+l("M252,326 L260,404",15,INK)
   +s("M136,398 C170,406 232,406 266,398 L272,470 C304,474 326,500 332,640 L70,640 C76,500 98,474 130,470Z",HAIR,{in:1})+only(`<g clip-path="url(#wa-${me})">${dots(100,520,60,110,(x,y)=>-x*.6+y*.2+.25,GR,9.5,3.6)}</g>`)
   +s("M150,476 L252,476 L246,548 C226,558 176,558 156,548Z",HAIR,{in:1})+l("M152,490 L250,490",3.4,GR,{a:'stroke-dasharray="7 9"'})
   +only(`<g data-k="pen" transform="rotate(8 226 470)"><path d="M218,486 L218,440 L226,424 L234,440 L234,486Z" fill="${RED}" stroke="${INK}" stroke-width="4.400" stroke-linejoin="round"/><path d="M218,440 L226,424 L234,440Z" fill="${WOOD}" stroke="${INK}" stroke-width="4" stroke-linejoin="round"/></g>`)
   +s("M158,312 C176,334 226,334 244,312 L252,330 C232,350 214,352 208,350 L224,380 L200,372 L180,384 L192,350 C172,350 156,340 150,330Z",TEAL,{in:1,w:4.4})+l("M194,346 C198,340 206,340 210,346",3.4);
  /* data-k=jn: a lowered arm. where the round end of the sleeve lies on the shirt its ink ring turns into a cream seam, so the sleeve grows out of the shirt instead of lying on it */
  const join=n=>only(`<g data-k="jn${n}"><path d="${n===2?"M309,359.600 A32.500,32.500 0 0 0 274.600,400.400":"M93,359.600 A32.500,32.500 0 0 1 127.400,400.400"}" fill="none" stroke="${CR}" stroke-width="6.600"/></g>`);
  const mug=g("mug",s("M22,-16 C52,-22 52,24 20,20",(art?"none":col),{w:9})+s("M-30,-32 L30,-32 L25,34 C10,40 -10,40 -25,34Z",CR)+only(`<path d="M-28.500,-6 L28.500,-6 L26.500,16 L-26.500,16Z" fill="${RED}"/>`)+s("M-30,-32 C-16,-40 16,-40 30,-32 C16,-25 -16,-25 -30,-32Z","#54300f",{w:4,in:1}));
  const roll=g("roll",s("M-120,-30 L112,-30 C126,-30 126,30 112,30 L-120,30 C-134,30 -134,-30 -120,-30Z",CR)+only(dots(10,9,88,13,(x,y)=>y*.5+.4,"#e2d2b8",8,2.8))+l("M112,-30 C98,-30 98,30 112,30",4)+l("M112,-14 C106,-12 106,14 113,14",3.4)+s("M-24,-31 L4,-31 L4,31 L-24,31Z",RED,{in:1,w:4}));
  const tube=cfg.tube?g("tube",roller(cfg.tube,s,l,only)):"";
  /* data-k=bk: a raised arm comes out from behind the body, so the shirt closes over the sleeve */return `<g ${L==="plate"?'transform="translate(-9 10)"':""}><g data-k="bk"></g><g data-k="fig"><g data-k="body">${body}</g></g>${tube}<g data-k="fig2">${roll}<g data-k="head">${head}</g></g><g>${g("sl1",sleeve("s1"))}${join(1)}${limb("f1",50,SKIN)}${cuff("c1")}${g("sl2",sleeve("s2"))}${join(2)}${limb("f2",50,SKIN)}${cuff("c2")}</g>${mug}${hand("h1")}${hand("h2")}</g>`};
 const roller=(w,s,l,only)=>{const h=58,a=w/2+14;return l(`M${-a-10},0 L${-a-10},48 L${a+10},48 L${a+10},0`,15)+l(`M${-a-10},0 L${-a-10},48 L${a+10},48 L${a+10},0`,6,"#cfc9be")
   +s(`M${-a},${-h/2} L${a},${-h/2} C${a+9},${-h/2} ${a+9},${h/2} ${a},${h/2} L${-a},${h/2} C${-a-9},${h/2} ${-a-9},${-h/2} ${-a},${-h/2}Z`,"var(--roll,#2b2a28)")
   +only(`<g data-k="tubedots">${Array.from({length:Math.ceil(a/6)},(_,i)=>[0,1,2].map(j=>`<circle cx="${f(-a+8+i*12+(j&1)*6)}" cy="${f(4+j*9)}" r="${f(2+j*1.3)}"/>`).join("")).join("")}</g>`)+l(`M${-a+14},-16 L${a-60},-16`,6,"var(--shine,#8f887e)")+l(`M${a-44},-16 L${a-30},-16`,6,"var(--shine,#8f887e)")
   +s(`M${-a-16},-13 L${-a-4},-13 L${-a-4},13 L${-a-16},13Z`,"#cfc9be",{w:4,in:1})+s(`M${a+4},-13 L${a+16},-13 L${a+16},13 L${a+4},13Z`,"#cfc9be",{w:4,in:1})};
 const pole=L=>{const art=L==="art",c=L==="edge"?CR:TEAL;return art?`<path data-d="pole" fill="none" stroke="${INK}" stroke-width="25" stroke-linecap="round"/><path data-d="pole" fill="none" stroke="${WOOD}" stroke-width="15" stroke-linecap="round"/><path data-d="pole" fill="none" stroke="${WD2}" stroke-width="4" stroke-dasharray="34 16 60 22" transform="translate(1 4)"/>`:`<path data-d="pole" fill="none" stroke="${c}" stroke-width="${25+E*2}" stroke-linecap="round" ${L==="plate"?'transform="translate(-9 10)"':""}/>`};
 svg.innerHTML=`<defs><clipPath id="wf-${me}"><path d="M116,120 C114,160 98,186 100,226 C104,280 150,312 201,312 C252,312 298,280 302,226 C304,186 288,160 286,120Z"/></clipPath><clipPath id="wh-${me}"><path d="M104,132 L112,58 C140,40 258,38 290,56 L298,132 C262,112 140,112 104,132Z"/></clipPath><clipPath id="wb-${me}"><path d="M62,640 L70,420 C74,350 116,330 162,322 L240,322 C286,330 328,350 332,420 L340,640Z"/></clipPath><clipPath id="wa-${me}"><path d="M136,398 C170,406 232,406 266,398 L272,470 C304,474 326,500 332,640 L70,640 C76,500 98,474 130,470Z"/></clipPath></defs>`+"@@";
 /* order of paint: plates, paper, then ink. the pole runs between body and hands, so it is slipped in after the head */
 const put=(str,L)=>str.replace('</g></g><g><g data-k="sl1">',`</g></g>${L==="plate"?pole(L).replace('transform="translate(-9 10)"',""):pole(L)}<g><g data-k="sl1">`);
 svg.innerHTML=svg.innerHTML.replace("@@",["plate","edge","art"].map(L=>put(draw(L),L)).join(""));
 const all=(a,k)=>svg.querySelectorAll(`[data-${a}="${k}"]`),memo={},K=k=>memo["k"+k]||(memo["k"+k]=all("k",k)),D=k=>memo["d"+k]||(memo["d"+k]=all("d",k));
 const K2=(k,i)=>[...new Set([...D(k)].map(n=>n.parentNode))].map(p=>p.querySelector(`[data-d="${k}"]`))[i];const tr=(k,v)=>K(k).forEach(n=>n.setAttribute("transform",v)),show=(k,v)=>K(k).forEach(n=>n.style.display=v?"":"none"),dd=(k,v)=>D(k).forEach(n=>n.setAttribute("d",v)),dshow=(k,v)=>D(k).forEach(n=>n.style.display=v?"":"none");
 const pick=(a,v)=>svg.querySelectorAll(`[data-${a}]`).forEach(n=>n.style.display=n.dataset[a]===v?"":"none");
 const S=cfg.s||1,X=cfg.x,Y=cfg.y;/* where the figure stands: his own (0,0) in stage units */
 const P=(x,y)=>[X+x*S,Y+y*S];
 const st={eye:"open",mouth:"big",sweat:0,roll:0,mug:0,pole:1,lean:0,hr:0,fx:0,fy:0,by:0,brow:0,h1:["grip",0,0,0],h2:["grip",0,0,0]};
 /* arm: shoulder -> hand through an elbow that hangs. in stage units */
 const arm=(n,sh,h,bend)=>{const el=[(sh[0]+h[0])/2+bend[0]*S,(sh[1]+h[1])/2+bend[1]*S],q=t=>mix(mix(sh,el,t),mix(el,h,t),t),dv=t=>{const a=mix(sh,el,t),b=mix(el,h,t),m=Math.hypot(b[0]-a[0],b[1]-a[1])||1;return[(b[0]-a[0])/m,(b[1]-a[1])/m]};
  const T=.5,m=q(T),v=dv(T),pt=p=>f((p[0]-X)/S)+","+f((p[1]-Y)/S);const v0=dv(0),bk=(d,h)=>{const o=[sh[0]-v0[0]*d*S,sh[1]-v0[1]*d*S],e=Math.sqrt(Math.max(0,900-d*d))*S;return`M${pt([o[0]-v0[1]*e,o[1]+v0[0]*e])} L${pt([o[0]+v0[1]*e,o[1]-v0[0]*e])}`};dd("s"+n+"o",`M${pt(sh)} l.1,.1`);dd("s"+n+"x",bk(-1,0)+bk(13.5,0));dd("s"+n,`M${pt(sh)} Q${pt(mix(sh,el,T))} ${pt(m)}`);dd("f"+n,`M${pt(m)} Q${pt(mix(el,h,T))} ${pt(h)}`);
  const c=(a,b)=>`M${pt([m[0]+v[0]*a*S,m[1]+v[1]*a*S])} L${pt([m[0]+v[0]*b*S,m[1]+v[1]*b*S])}`;dd("c"+n,c(-4,18));dd("c"+n+"i",c(1,13))};
 ["s1","s1o","s1x","f1","c1","c1i","s2","s2o","s2x","f2","c2","c2i"].forEach(k=>D(k).forEach(n=>n.setAttribute("transform",`translate(${X} ${Y}) scale(${S})`)));
 const api={st,P,paint(o={}){Object.assign(st,o);const r=st;
   const fg=`translate(${f(X)} ${f(Y+r.by*S)}) scale(${S}) rotate(${f(r.lean)} 201 640)`;tr("fig",fg);tr("fig2",fg);tr("jn1",fg);tr("jn2",fg);tr("head",`translate(${f(r.hx||0)} ${f(r.hy||0)}) rotate(${f(r.hr)} 201 300)`);tr("feat",`translate(${f(r.fx)} ${f(r.fy)})`);
   tr("bl",`translate(0 ${f(-r.brow)}) rotate(${f(-(r.bt||0))} 170 146)`);tr("br",`translate(0 ${f(-r.brow)}) rotate(${f(r.bt||0)} 232 146)`);tr("tash",`rotate(${f(r.tash||0)} 201 240)`);
   if(memo.eye!==r.eye){pick("e",memo.eye=r.eye)}if(memo.mo!==r.mouth){pick("m",memo.mo=r.mouth)}all("x","sweat").forEach(n=>n.style.display=r.sweat?"":"none");
   show("roll",r.roll);show("pen",r.pen!==0);show("mug",r.mug);show("tube",r.tube);dshow("pole",r.pole);
   const a=(r.lean||0)*Math.PI/180,sho=(x,y)=>{const dx=x-201,dy=y-640;return P(201+dx*Math.cos(a)-dy*Math.sin(a),640+dx*Math.sin(a)+dy*Math.cos(a)+r.by)};
   arm(1,sho(96,392),[r.h1[1],r.h1[2]],r.b1||[-26,40]);arm(2,sho(306,392),[r.h2[1],r.h2[2]],r.b2||[30,40]);
   for(const n of[1,2]){const h=r["h"+n],k=!!r["k"+n],jn=!k&&!r.tube,js=r["j"+n]||"";if(memo["j"+n]!==jn+js){memo["j"+n]=jn+js;show("jn"+n,jn);K("jn"+n).forEach(e=>e.style.strokeDasharray=js)}if(memo["b"+n]!==k){memo["b"+n]=k;const to=K("bk");K("sl"+n).forEach((e,i)=>k?to[i].append(e):(K("jn"+n)[i-2]||K2("f"+n,i)).before(e))}if(memo["h"+n]!==h[0]){K("h"+n).forEach(q=>[...q.children].forEach(c=>c.style.display=c.dataset.h===h[0]?"":"none"));memo["h"+n]=h[0]}tr("h"+n,`translate(${f(h[1])} ${f(h[2])}) rotate(${f(h[3])}) scale(${f(S*(h[4]||1)*100)/100} ${S*Math.abs(h[4]||1)})`)}
   if(r.mug)tr("mug",`translate(${f(r.mug[0])} ${f(r.mug[1])}) rotate(${f(r.mug[2]||0)}) scale(${S})`);if(r.roll)tr("roll",`translate(${r.roll[0]} ${r.roll[1]}) rotate(${r.roll[2]})`);return api},
  tube(x,y,rot=0){tr("tube",`translate(${f(x)} ${f(y)}) rotate(${f(rot)})`)},pole(a,b){dd("pole",`M${f(a[0])},${f(a[1])} L${f(b[0])},${f(b[1])}`)},
  blink(v){tr("blink",v?"translate(0 176) scale(1 .12) translate(0 -176)":"")},ink(c,s,d){svg.style.setProperty("--roll",c);svg.style.setProperty("--shine",s);K("tubedots").forEach(n=>n.setAttribute("fill",d))}};
 return api}
