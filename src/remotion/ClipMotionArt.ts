import { motionAction, paintAction } from "./MotionAction";
import { mixFrameColor as blend } from "../lib/motion-frames";
import type { MotionBrandCi, MotionSceneProps, MotionTemplateId } from "../lib/motion-broll-catalog";

type Context = CanvasRenderingContext2D;

// Pick the higher-contrast ink even with a custom, mid-tone brand surface.
export function inkFor(hex: string) {
  const [r, g, b] = [1, 3, 5].map(i => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4;
  });
  return r * .2126 + g * .7152 + b * .0722 > .179 ? "#000000" : "#FFFFFF";
}

export function paintClipMotionArt(
  ctx: Context, template: MotionTemplateId, props: MotionSceneProps, brand: MotionBrandCi, p: number,
  label: (text: string, y: number, size: number, ink: string, lines: number) => void,
  suppressTopHeader = false,
) {
  const { direction, footage } = brand;
  let { backgroundColor: paper, primaryColor: primary, accentColor: accent } = brand;
  let movement = 0;
  if (footage) {
    const { before, after } = footage;
    const t = p * p * (3 - 2 * p);
    const tint = blend(before.color, after.color, t);
    // Keep the same ink polarity through the cut. Don't turn a dark story
    // into a bright card or mute type against a midtone source.
    const weight = direction === "night" ? .29 : .44;
    const ink = inkFor(paper);
    for (let w = weight; w >= .02; w -= .02) {
      const tinted = blend(paper, tint, w);
      if (inkFor(tinted) === ink) { paper = tinted; break; }
    }
    primary = blend(primary,tint,.14);
    accent = blend(accent,tint,.1);
    movement = before.movement * (1-t) + after.movement * t;
  }
  const ink = inkFor(paper);
  const dark = ink === "#FFFFFF";
  const night = direction === "night";
  const rise = (delay: number) => 1 - (1 - Math.min(1, Math.max(0, (p - delay) * (night ? 3 : 5)))) ** 3;
  const sway = Math.sin(p * Math.PI * 2) * (footage ? .55 + movement * .65 : 1);
  const text = [props.title, props.subtitle, ...props.items ?? []].join(" ");
  ctx.fillStyle = paper;
  ctx.fillRect(0, 0, 540, 960);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  function dot(x: number, y: number, r: number, color: string) {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
  }
  function line(color: string, width: number, ...points: number[]) {
    ctx.beginPath();
    ctx.moveTo(points[0], points[1]);
    for (let i = 2; i < points.length; i += 2) ctx.lineTo(points[i], points[i + 1]);
    if (width) {
      ctx.lineWidth = width;
      ctx.strokeStyle = color;
      ctx.stroke();
    } else {
      ctx.fillStyle = color;
      ctx.fill();
    }
  }
  function glow(x: number, y: number, r: number, color: string) {
    const gradient = ctx.createRadialGradient(x, y, 0, x, y, r);
    gradient.addColorStop(0, color);
    gradient.addColorStop(1, color.slice(0, 7) + "00");
    ctx.fillStyle = gradient;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  if (footage) {
    // Stable grain follows the neighboring detail level without frame flicker.
    const grain = (footage.before.texture + footage.after.texture) / 2;
    ctx.fillStyle = ink;
    ctx.globalAlpha = .065 * grain;
    for (let i = 1; i <= 1300; i++) {
      ctx.fillRect((i * 347 + i*i*17) % 541, (i * 829 + i*i*31) % 967, 1.4, 1.4);
    }
    ctx.globalAlpha = 1;
  }
  ctx.save();
  const full = props.subtitle?.trim();
  const labels = [props.title, props.badgeText, props.leftText, props.rightText, ...props.items ?? []];
  const automatic = full && labels.every(value => !value || full.includes(value));
  const action = automatic && motionAction(direction, full);
  if (action && full) {
    // Only step through an explicit three-part instruction. Thai spaces
    // alone don't establish that three phrases are separate stages.
    const stages = full.split(/\s+/);
    const sequence = stages.length === 3 && (
      (action === "sow" && /เตรียมดิน/.test(stages[0]) && /เมล็ด/.test(stages[1]) && /กลบ/.test(stages[2])) ||
      (action === "fold-unfold" && /รีดสัน/.test(stages[1]) && /กางออก|คลี่ออก/.test(stages[2])) ||
      (action === "map" && /ทิศเหนือ/.test(stages[1]) && /ลากเส้น/.test(stages[2]))
    );
    if (suppressTopHeader) {
      ctx.translate(270, 548);
      ctx.scale(.7, .7);
      ctx.translate(-270, -548);
    }
    paintAction(ctx, action, p, {paper, primary, accent, ink}, full, sequence);
    ctx.restore();
    ctx.textBaseline = "middle";
    if (sequence) {
      const i = p < .29 ? 0 : p < .62 ? 1 : 2;
      label(stages[i], 614, 41, ink, 2);
      for (let step = 0; step < 3; step++) {
        line(step === i ? primary : ink + "36", 5, 207 + step * 45, 670, 240 + step * 45, 670);
      }
    } else label(full, 619, full.length > 32 ? 35 : 42, ink, full.length > 32 ? 3 : 2);
    return;
  }
  const steps = props.items ?? [];
  if (direction === "illustrated" && /checklist|progression|flow-diagram/.test(template)
      && steps.length >= 2 && !/\d/.test(text)
      && props.title === steps[0] && steps.length <= 3) {
    // Draw a notebook and reveal the actual steps in order. No red crosses
    // or success marks that suggest the speaker has judged the outcome.
    ctx.translate(270, 388);
    ctx.rotate(-.035 * (1 - rise(0)));
    ctx.fillStyle = primary;
    ctx.fillRect(-210, -94, 433, 397);
    ctx.fillStyle = paper;
    ctx.fillRect(-217, -107, 432, 397);
    ctx.strokeStyle = ink;
    ctx.lineWidth = 4;
    ctx.strokeRect(-217, -107, 432, 397);
    for (let x = -165; x <= 165; x += 55) line(ink, 8, x, -124, x, -91);
    ctx.restore();
    ctx.textBaseline = "middle";
    steps.forEach((item, i) => {
      const enter = rise(.02 + i * .19);
      const y = 374 + i * 112;
      ctx.globalAlpha = enter;
      line(ink + "35", 2, 86, y + 44, 452, y + 44);
      line(primary, 6, 86, y + 44, 86 + 82 * enter, y + 44);
      label(item, y + 9 * (1 - enter), 31, ink, 2);
    });
    return;
  }
  if (direction === "archive" && /บันทึก|หนังสือ|สมุด|เอกสาร|จดหมาย/.test(text)) {
    glow(270, 357, 260, primary + "45");
    ctx.translate(270, 355);
    for (const side of [-1, 1]) {
      ctx.save();
      ctx.scale(side * (.35 + .65 * rise(0)), 1);
      line(primary, 0, 0, -63, 165, -99, 165, 96, 0, 128);
      line(accent, 0, 0, -71, 153, -113, 153, 84, 0, 121);
      for (let i = 0; i < 6; i++) {
        const y = -38 + i * 23;
        line(inkFor(accent) + "70", 3, 19, y, 19 + 110 * rise(i * .06), y - 27 * rise(i * .06));
      }
      ctx.restore();
    }
  } else if (night || direction === "archive") {
    // Parallax, with the furthest layers barely moving. Leave the shadows intact.
    const light = night ? "#B1CDE7" : accent;
    const shadow = dark ? paper : ink;
    glow(335, 325, 330, light + "54");
    dot(337 - p * 6, 307 - 11 * p, 54, light + "DF");
    for (let i = 0; i < 3; i++) {
      ctx.save();
      ctx.translate((p - .5) * (i + 1) * 12, 0);
      ctx.fillStyle = shadow + ["5A", "9A", "EF"][i];
      ctx.beginPath();
      ctx.moveTo(-50, 535);
      for (let x = -50; x < 600; x += 5) {
        ctx.lineTo(x, 335 + i * 62 + 34 * Math.sin(x / 89 + i * 2) + Math.sin(x) * 3);
      }
      ctx.lineTo(600, 535);
      ctx.fill();
      ctx.restore();
    }
    if (/บ้าน|ห้อง|ประตู|ศาลา|หน้าต่าง|เรือน|house|window/i.test(text)) {
      ctx.fillStyle = shadow;
      ctx.fillRect(170, 383, 190, 94);
      line(shadow, 0, 130, 401, 185, 365, 245, 309, 300, 364, 403, 404);
      line(light + "77", 2, 245, 309, 300, 364, 403, 404);
      line(shadow, 5, 315, 364, 315, 330);
      glow(292, 423, 69 + 4 * sway, accent + "55");
      ctx.fillStyle = accent;
      ctx.globalAlpha = .42 + .52 * rise(.18);
      for (let i = 0; i < 4; i++) ctx.fillRect(276 + (i % 2) * 14, 402 + Math.floor(i / 2) * 19, 11, 16);
      ctx.globalAlpha = 1;
    }
    if (!night && /เรือ|น้ำ|ฝั่ง|ท่า|ทะเล|river|boat/i.test(text)) {
      // River, longboat and sail, kept separate from the nocturnal forest.
      ctx.fillStyle = paper;
      ctx.fillRect(0, 415, 540, 120);
      ctx.save();
      ctx.translate(219 + p * 78, 410 + sway * 2);
      line(accent, 0, -86, -16, -54, -7, 62, -7, 95, -28, 66, 4, -48, 4);
      line(accent, 3, 0, -6, 0, -117);
      line(primary, 0, -6, -111, -69, -24, -6, -15);
      line(accent, 0, 5, -103, 51, -26, 5, -16);
      ctx.restore();
      for (let i = 0; i < 52; i++) {
        const x = (i * 137 + sway * 7) % 540;
        const y = 426 + i * 43 % 88;
        line(accent + "66", 1, x, y, x + (i % 6) * 11, y);
      }
    }
    if (night) for (let i = 0; i < 18; i++) {
      const x = (i % 2 ? 540 : 0) + (i % 2 ? -1 : 1) * ((i * 29) % 125) + p * 17;
      const y = 140 + i * 17;
      line(shadow, 7, x, 510, x - 9, y + 62, x, y);
      line(shadow, 3, x - 9, y + 96, x + 22, y + 46, x + 21, y + 20);
      line(shadow, 3, x - 7, y + 72, x - 27, y + 46, x - 40, y + 20);
    }
    for (let i = 0; i < 40; i++) dot((i * 139 + p * 24) % 540, 150 + i * 83 % 345 - p * 15, i % 3 + .3, accent + "66");
    const fog = ctx.createLinearGradient(0, 440, 0, 536);
    fog.addColorStop(0, paper + "00");
    fog.addColorStop(1, paper);
    ctx.fillStyle = fog;
    ctx.fillRect(0, 440, 540, 520);
  } else if (direction === "wellness") {
    glow(270, 320, 295, primary + "38");
    const breathe = 1 - Math.cos(2 * Math.PI * p);
    for (let i = 0; i < 4; i++) {
      ctx.beginPath();
      ctx.arc(270, 356, 96 + i * 19 + breathe * 7, 0, Math.PI * 2);
      ctx.strokeStyle = primary + "45";
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    dot(270, 356, 92 + 5 * breathe, primary);
    ctx.fillStyle = inkFor(primary);
    ctx.globalAlpha = .84;
    ctx.beginPath();
    if (/นอน|พักผ่อน|sleep/i.test(text)) {
      ctx.arc(270, 353, 53, .09 * Math.PI, 1.41 * Math.PI);
      ctx.bezierCurveTo(231, 361, 273, 391, 321, 368);
    } else {
      ctx.moveTo(270, 405);
      ctx.bezierCurveTo(129, 305, 250, 283, 270, 337);
      ctx.bezierCurveTo(290, 283, 411, 305, 270, 405);
    }
    ctx.fill();
    ctx.globalAlpha = 1;
    for (const side of [-1, 1]) {
      ctx.save();
      ctx.translate(270 + side * 285, 514);
      ctx.scale(-side, 1);
      ctx.rotate(sway * .035 * side);
      ctx.strokeStyle = primary;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.quadraticCurveTo(90, -66, 89, -214);
      ctx.stroke();
      for (let j = 1; j <= 6; j++) {
        const t = j / 7;
        ctx.fillStyle = primary + (j % 2 ? "90" : "50");
        ctx.beginPath();
        ctx.ellipse(90 * t * (2 - t) + (j % 2 ? 18 : -18), -132 * t - 82 * t * t - 24, 13, 35, j % 2 ? .85 : -.58, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  } else if (direction === "illustrated") {
    for (let x = 15; x < 540; x += 25) for (let y = 12; y < 510; y += 25) dot(x, y, 1, ink + "16");
    ctx.translate(251, 351 + 4 * sway);
    line(ink, 8, -56, 125, -12, 71, 39, 120, 55, 119);
    line(ink, 8, -12, 71, -5, -6);
    line(ink, 7, -7, 14, -58, 40, -37, 69);
    line(ink, 7, -5, 14, 54, 34, 96 + 7 * sway, -8 - rise(.04) * 34);
    dot(-5, -55, 58, ink);
    dot(-5, -55, 51, paper);
    for (const x of [2, 27]) dot(x, -61, 4, ink);
    line(ink, 4, 5, -43, 17, -38, 29, -44);
    line(primary, 0, -19, 0, -68, 7, -101, -7 + 12 * sway, -94, 17, -65, 25, -9, 10);
    line(primary, 15, -30, -1, 14, 0);
    ctx.translate(102, -87);
    ctx.scale(rise(.06), rise(.06));
    dot(0, 0, 27, accent);
    const mark = inkFor(accent);
    if (/เวลา|นาที|วินาที|ชั่วโมง/.test(text)) {
      line(mark, 3, 0, -17, 0, 0, 15 * Math.cos(p * 6), 15 * Math.sin(p * 6));
    } else if (/วาด|วงกลม/.test(text)) {
      ctx.beginPath();
      ctx.arc(0, 0, 15, 0, Math.PI * 2 * rise(.15));
      ctx.strokeStyle = mark;
      ctx.lineWidth = 3;
      ctx.stroke();
    } else line(mark, 4, -7, -1, 0, 7, 9, -4);
    for (let i = 0; i < 7; i++) {
      ctx.rotate(Math.PI / 4);
      line(primary, 4, 0, 39, 0, 48 + 3 * sway);
    }
  } else {
    glow(270, 345, 255, primary + "45");
    ctx.save();
    ctx.translate(270, 356 + 3 * sway);
    if (/ราคา|บาท|ส่วนลด|ลดเหลือ/.test(text)) {
      ctx.rotate(-.23 + .15 * rise(0));
      line(primary, 0, -137, -72, 65, -72, 141, 0, 65, 72, -137, 72);
      dot(82, 0, 14, paper);
      line(accent, 4, 82, 0, 183, -102, 205, -92);
      const mark = inkFor(primary);
      for (let i = 0; i < 3; i++) line(mark, 9, -96, i * 27 - 28, -96 + (i ? 75 : 116) * rise(.07 * i), i * 27 - 28);
    } else if (/ชาร์จ|แบตเตอรี่/.test(text)) {
      ctx.lineWidth = 9;
      ctx.strokeStyle = ink;
      ctx.beginPath();
      ctx.roundRect(-121, -64, 231, 128, 15);
      ctx.stroke();
      line(ink, 14, 127, -18, 127, 18);
      // A lightning bolt indicates charging without claiming a charge percentage.
      ctx.scale(.85 + .15 * rise(.02), .85 + .15 * rise(.02));
      line(primary, 0, 6, -51, -48, 8, -10, 8, -23, 53, 37, -12, 0, -12);
    } else if (/แก้ว|มิลลิลิตร|ขวด|น้ำดื่ม/.test(text)) {
      line(accent, 0, -79, -40 + 6 * sway, 79, -40 - 6 * sway, 58, 95, -58, 95);
      line(ink, 7, -96, -104, -62, 108, 62, 108, 96, -104, -96, -104);
      line(primary, 8, -68, -78, -49, 45);
    } else if (/กรัม|น้ำหนัก|กิโล/.test(text)) {
      line(primary, 0, -122, 99, -87, -38, 87, -38, 122, 99);
      line(ink, 8, -119, -66, 119, -66);
      dot(0, 28, 47, paper);
      line(ink, 6, 0, 28, 22 * rise(.11), 1);
      dot(0, 28, 6, ink);
    } else if (/ฝน|พายุ/.test(text)) {
      dot(-66, -39, 43, ink);
      dot(0, -68, 63, ink);
      dot(68, -42, 46, ink);
      line(ink, 0, -66, -41, 68, -42, 68, 4, -66, 4);
      for (let i = 0; i < 7; i++) {
        const y = 23 + (i * 41 + p * 200) % 89;
        line(accent, 6, -80 + i * 28, y, -87 + i * 28, y + 16);
      }
    } else if (/เวลา|นาที|ชั่วโมง|วินาที|นาฬิกา/.test(text)) {
      dot(0, 0, 110, primary);
      dot(0, 0, 100, paper);
      for (let i = 0; i < 12; i++) dot(82 * Math.sin(i * Math.PI / 6), 82 * Math.cos(i * Math.PI / 6), 3, ink);
      line(ink, 7, -33, -31, 0, 0, 68 * Math.cos(p * 4), 68 * Math.sin(p * 4));
    } else if (direction === "product") {
      ctx.translate(0, -5);
      line(primary, 0, -100, -57, 0, -108, 100, -57, 0, -5);
      line(accent, 0, -100, -48, -5, 2, -5, 119, -100, 65);
      line(primary, 0, 100, -48, 5, 2, 5, 119, 100, 65);
      line(paper, 9, -53, -81, 54, -30, 54, 10);
    } else if (/เมือง|ตึก|อาคาร|ตลาด|กรุงเทพ|city|town/i.test(text)) {
      ctx.translate(-270, -356 - 3 * sway);
      for (let i = 0; i < 12; i++) {
        const h = (70 + (i * 113) % 145) * rise(i * .018);
        ctx.fillStyle = (i % 4 === 0 ? primary : ink) + "73";
        const x = 38 + i * 39 - p * 9;
        ctx.fillRect(x, 469 - h, 34, h);
        ctx.fillStyle = paper;
        for (let y = 480 - h; y < 454; y += 16) ctx.fillRect(x + 8, y, 17, 5);
      }
    } else {
      // A restrained folding sheet for general editorial inserts.

      ctx.rotate(-.08 + .08 * rise(0));
      ctx.fillStyle = primary;
      ctx.fillRect(-99, -98, 210, 213);
      ctx.fillStyle = ink;
      ctx.fillRect(-112, -113, 210, 213);
      ctx.fillStyle = primary;
      ctx.fillRect(-89, -88, 163 * rise(.04), 26);
      ctx.fillStyle = paper;
      for (let i = 0; i < 6; i++) ctx.fillRect(-89, i * 20 - 37, (i === 5 ? 81 : 163) * rise(.06 + .04 * i), 6);
    }
    ctx.restore();
  }
  ctx.restore();

  // Keep the headline and caption zones clear. Numbers are typeset verbatim,
  // never converted into a percentage or an invented scale.
  ctx.textBaseline = "middle";
  if (automatic && (/\d/.test(full) || !props.items?.length)) {
    // Short titles and extracted list items can drop a unit, a second price or
    // the end of a Thai compound. Prefer the intact sentence when it covers
    // every label. Keep a separate path for an explicitly authored comparison.
    const reveal = rise(0);
    ctx.globalAlpha = .35 + .65 * reveal;
    label(full, 616 + (1 - reveal) * 8, full.length > 32 ? 35 : 42, ink, 3);
    return;
  }
  if (/versus|before-after|pricing-verdict/.test(template) && props.leftText && props.rightText
      && props.leftText !== props.rightText) {
    label(props.leftText, 569, 38, ink, 2);
    ctx.globalAlpha = rise(.17);
    line(primary, 3, 204, 618, 204 + 132 * rise(.17), 618);
    label(props.rightText, 669, 38, ink, 2);
    return;
  }
  const title = props.title || props.subtitle || props.items?.[0] || "";
  const values = [props.badgeText, ...props.items ?? [], props.leftText, props.rightText];
  const details = [...new Set(values.filter((v): v is string => !!v && !title.includes(v)))];
  // Avoid repeating an abbreviated label already present in a longer line.
  for (let i = details.length - 1; i >= 0; i--) {
    if (details.some(other => other !== details[i] && other.includes(details[i]))) details.splice(i, 1);
  }
  if (!details.length && props.subtitle && !props.subtitle.includes(title)) details.push(props.subtitle);
  const reveal = rise(0);
  ctx.globalAlpha = .35 + .65 * reveal;
  label(title, (details.length ? 566 : 602) + 12 * (1 - reveal), 43, ink, 2);
  ctx.globalAlpha = 1;
  if (details.length) {
    const phase = Math.max(0, (p - .1) / .9) * details.length;
    const index = Math.min(details.length - 1, Math.floor(phase));
    const enter = rise(.1 + .9 * index / details.length - .04);
    ctx.globalAlpha = enter;
    label(details[index], 661 + 10 * (1 - enter), 34, ink, 2);
    if (details.length > 1) for (let i = 0; i < details.length; i++) {
      dot(270 + 16 * (i - (details.length - 1) / 2), 721, i === index ? 4 : 2, i === index ? primary : ink + "66");
    }
  }
}
