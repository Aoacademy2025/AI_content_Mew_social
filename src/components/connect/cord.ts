/**
 * The yellow cord of the page: through the numbers of the steps, under the button, out of the sheet and into the plug.
 * Everything it joins is laid out by the browser, so it is measured and drawn again whenever one of them moves.
 */
export type CordView = "claude" | "tech" | "connected" | "free" | "error" | "chatgpt" | "grok";
type Box = { x: number; y: number; w: number; h: number; cx: number; cy: number };

/** `inn`: how far the plug is in the socket, 0 to 1. */
export function drawCord(root: HTMLElement, view: CordView, inn: number) {
  const sheet = root.querySelector<HTMLElement>(".cx-main-sheet");
  const plug = root.querySelector<HTMLElement>(".cx-plug");
  const socket = root.querySelector<HTMLElement>(".cx-sock");
  const cord = root.querySelector<SVGElement>(".cx-cord");
  const pane = sheet?.querySelector<HTMLElement>(".cx-pan");
  if (!sheet || !plug || !socket || !cord || !pane) return;

  const test = view === "chatgpt" || view === "grok";
  const face = test ? "plug-test" : view === "error" ? "plug-oops" : inn > .5 ? "plug-in" : "plug";
  const picture = plug.querySelector("img");
  if (picture && picture.getAttribute("src") !== `/connect/${face}.svg`) picture.src = `/connect/${face}.svg`;
  root.toggleAttribute("data-in", inn > .98);

  const base = sheet.getBoundingClientRect();
  const at = (node: Element): Box => {
    const r = node.getBoundingClientRect();
    const x = r.left - base.left;
    const y = r.top - base.top;
    return { x, y, w: r.width, h: r.height, cx: x + r.width / 2, cy: y + r.height / 2 };
  };
  const wide = window.matchMedia("(min-width: 1001px)").matches;
  const u = wide ? Math.min(window.innerWidth / 1440, Math.max(window.innerHeight, 600) / 900) : 1;
  const dots = [...pane.querySelectorAll("ol > li > .cx-bd")].map(at);
  const button = pane.querySelector(".pk-go");
  const go = button ? at(button) : null;
  const so = at(socket);
  const pw = plug.offsetWidth;
  const ph = pw * .69;

  // The plug
  const out = so.x - pw - (wide ? 12 * u : 4);
  const home = so.x + so.w * .42 - pw * .703;
  let px = out + (home - out) * inn;
  let py = so.cy - ph * .5;
  let turn = 0;
  if (test) {
    px = wide ? base.width - pw * 1.2 : base.width - pw - 30;
    const words = pane.querySelector(".cx-half");
    const text = words ? at(words) : null;
    py = wide ? 70 * u : text ? text.y + text.h - ph - 28 : 0;
  } else if (view === "error") {
    px += wide ? -30 * u : 7;
    py += wide ? 14 * u : 2;
    turn = wide ? 13 : 12;
  }
  plug.style.transform = `translate(${px}px,${py}px) rotate(${turn}deg)`;

  // The cord
  const tx = px + pw * .04;
  const ty = py + ph * (.5 + turn * .004);
  const through = (list: Box[]) => list.map((dot) => `L${dot.cx} ${dot.cy}`).join("");
  let d = "";
  if (wide) {
    if ((view === "claude" || view === "tech") && dots.length) {
      const last = dots[dots.length - 1];
      const steps = pane.querySelector("ol > li:last-child");
      const end = steps ? at(steps) : last;
      const y = end.y + end.h + 24 * u;
      d = `M${dots[0].cx} ${dots[0].cy}${through(dots.slice(1))}L${last.cx} ${y - 34 * u}C${last.cx} ${y - 4 * u} ${last.cx + 26 * u} ${y} ${last.cx + 70 * u} ${y}`
        + `L${base.width - 70 * u} ${y}C${base.width + 14 * u} ${y} ${tx - 64 * u} ${ty} ${tx} ${ty}`;
    } else if (go) {
      if (view === "free") dots.reverse();
      if (dots.length) {
        const last = dots[dots.length - 1];
        d = `M${dots[0].cx} ${dots[0].cy}${through(dots.slice(1))}`
          + (view === "free"
            ? `C${last.cx - 63 * u} ${last.cy} ${last.cx - 61 * u} ${go.cy - 26 * u} ${go.x + 50 * u} ${go.cy}`
            : `C${last.cx} ${last.cy + 50 * u} ${last.cx} ${go.cy - 30 * u} ${go.x + 70 * u} ${go.cy}`);
      } else d = `M${go.x + 40 * u} ${go.cy}`;
      const gx = go.x + go.w - 10 * u;
      d += `L${gx} ${go.cy}` + (test
        ? `C${gx + 90 * u} ${go.cy} ${tx - 150 * u} ${ty} ${tx} ${ty}`
        : `C${gx + 120 * u} ${go.cy + 34 * u} ${tx - 110 * u} ${ty + (view === "error" ? 20 : -6) * u} ${tx} ${ty}`);
    }
  } else {
    // On a phone it goes round outside the left edge of the screen.
    const x0 = -12;
    const intoPlug = `L${x0} ${ty - 80}C${x0} ${ty - 16} ${tx - 26} ${ty} ${tx + 4} ${ty}`;
    if (test) {
      // Not in use yet, so the cord is still rolled up.
      const cx = tx - 98;
      const cy = ty + 8;
      d = `M${tx + 4} ${ty}C${tx - 20} ${ty} ${cx + 60} ${cy - 26} ${cx} ${cy - 26}`;
      for (const r of [50, 38]) d += `C${cx - r * 1.15} ${cy - 26} ${cx - r * 1.15} ${cy + 22} ${cx} ${cy + 22}C${cx + r * 1.15} ${cy + 22} ${cx + r * 1.15} ${cy - 26} ${cx} ${cy - 26}`;
    } else if (view === "claude" && dots.length) {
      const [first] = dots;
      d = `M${tx + 4} ${ty}C${tx - 34} ${ty} ${x0 + 3} ${ty + 20} ${x0 + 3} ${ty + 90}L${x0 + 3} ${first.cy - 60}C${x0 + 3} ${first.cy - 10} ${first.cx - 30} ${first.cy} ${first.cx} ${first.cy}${through(dots.slice(1))}`;
    } else if (!dots.length) {
      d = `M34 ${base.height + 12}C34 ${base.height + 34} ${x0} ${base.height + 20} ${x0} ${base.height + 64}${intoPlug}`;
    } else {
      if (view === "free") dots.reverse();
      const last = dots[dots.length - 1];
      d = `M${dots[0].cx} ${dots[0].cy}${through(dots.slice(1))}`
        + (view === "free"
          ? `C${last.cx - 30} ${last.cy} ${x0} ${last.cy - 4} ${x0} ${last.cy + 56}`
          : `C${last.cx} ${last.cy + 66} ${x0} ${last.cy + 26} ${x0} ${last.cy + 96}`)
        + intoPlug;
    }
  }
  const width = 12 * Math.max(u, .72);
  cord.querySelectorAll("path").forEach((path, index) => {
    path.setAttribute("d", d);
    path.setAttribute("stroke-width", String(index ? width * .42 : width));
  });
}
