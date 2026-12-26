/**
 * The hall of the founding price. The picture says the number: it always has as many seats as the campaign, and as
 * many turquoise seats as are taken. Change the number and the picture follows.
 *
 * `fillHall` measures the page, so that every seat can be seen and counted and nobody is cut: a seat behind the words,
 * the button or the jumping figure is left out and another one is added elsewhere, and a person sits only where all of
 * them shows, from the seat to the fingertips.
 */
import { round, dice } from "./ink";
import { FREE_SEAT, TAKEN_SEAT, cast, person } from "./people";

/** How the rows stand. Sizes are in units of `w`. */
export interface HallShape {
  /** Seats of each row, from the back (small) to the front (large). */
  rows: number[];
  w: number;
  /** Where the back row stands. */
  top: number;
  /** How far the rows bend, and how far their seats turn. */
  curve: number;
  turn: number;
  /** Distance of the rows, 1 = a whole seat. */
  step?: number;
  /** Room of one seat; the drawing of a seat is 62 wide. */
  gap?: number;
  /** Nobody sits so close to the sides. */
  side?: number;
  /** Every second row stands this much to the side. */
  zig?: number;
  /** Rows are added at the back until the hall is this many pixels high; each is `grow` seats longer. */
  tall?: number;
  grow?: number;
  /** With a full hall only every n-th person throws the arms up, or nobody could be told apart. */
  calm?: number;
  seed: number;
}

interface Seat { key: string; row: number; x: number; y: number; size: number; turn: number }
type Box = [left: number, top: number, right: number, bottom: number];
/** Something on the page that a seat can hide behind. */
export interface Measured { getBoundingClientRect(): Pick<DOMRect, "left" | "top" | "right" | "bottom"> }

const SEAT_HIGH = 74;
/** More seats than this could not be counted on a screen: the hall then shows a hundred, in the same proportion. */
export const MOST_SEATS = 200;

export interface HallNumbers { total: number; taken: number }

/** Whole numbers inside their limits, and never more seats than can be drawn. */
export function hallNumbers({ total, taken }: HallNumbers): HallNumbers {
  const seats = Math.max(0, Math.floor(Number.isFinite(total) ? total : 0));
  const sold = Math.min(seats, Math.max(0, Math.floor(Number.isFinite(taken) ? taken : 0)));
  if (seats <= MOST_SEATS) return { total: seats, taken: sold };
  const share = Math.round(sold / seats * 100);
  // A single seat that is taken, or still free, is not rounded away.
  return { total: 100, taken: sold === 0 ? 0 : sold === seats ? 100 : Math.min(99, Math.max(1, share)) };
}

function placeSeats(hall: HallShape): { seats: Seat[]; height: number } {
  const { rows, w, curve, turn, step = .8, gap = 62, zig = 0 } = hall;
  const seats: Seat[] = [];
  let y = hall.top;
  rows.forEach((count, row) => {
    const size = w / count / gap;
    if (row) y += SEAT_HIGH * size * step;
    for (let j = 0; j < count; j += 1) {
      const u = (j + .5) / count * 2 - 1;
      seats.push({
        key: `${row}.${j}`, row, size, turn: u * turn,
        x: (j + .5 + (row % 2 ? zig : -zig)) * w / count,
        y: y - curve * u * u * (1 - row * .08),
      });
    }
  });
  return { seats, height: round(Math.max(0, ...seats.map((seat) => seat.y)) + 6) };
}

interface Filling {
  hall: HallShape;
  id: string;
  taken: number;
  seats: Seat[];
  height: number;
  /** The seat the jumping figure left. It is taken, and empty. */
  star?: string;
  /** Seats nobody sits on, because not all of a person would show. */
  empty: Set<string>;
}

/** Who sits where: the same share in every row, a few together. */
function chooseSeats({ hall, taken, seats, star, empty }: Filling): Set<string> {
  if (taken >= seats.length) return new Set(seats.map((seat) => seat.key));
  const roll = dice(hall.seed * 31 + 5);
  const side = hall.side ?? 0;
  const open = seats.filter((seat) => seat.key !== star && !empty.has(seat.key) && seat.x > side && seat.x < hall.w - side);
  for (let k = open.length - 1; k > 0; k -= 1) {
    const z = Math.floor(roll() * (k + 1));
    [open[k], open[z]] = [open[z], open[k]];
  }
  const rowSize = new Map<number, number>();
  for (const seat of seats) rowSize.set(seat.row, (rowSize.get(seat.row) ?? 0) + 1);
  const sitting = new Map<number, number>();
  const chosen = new Set<string>();
  for (const seat of open) {
    if (chosen.size >= taken) break;
    const here = sitting.get(seat.row) ?? 0;
    if (here >= Math.ceil(rowSize.get(seat.row)! / seats.length * taken - .25)) continue;
    sitting.set(seat.row, here + 1);
    chosen.add(seat.key);
  }
  for (const seat of open) {
    if (chosen.size >= taken) break;
    chosen.add(seat.key);
  }
  return chosen;
}

/** The hall as the inside of an svg. */
function drawHall(filling: Filling): { svg: string; box: string } {
  const { hall, id, taken, seats, star, height } = filling;
  const people = chooseSeats({ ...filling, taken: star ? taken - 1 : taken });
  // No room for a whole person: the seat is taken all the same, and the picture says so.
  const held = new Set<string>(star ? [star] : []);
  for (const seat of [...seats].reverse()) {
    if (people.size + held.size >= taken) break;
    if (!people.has(seat.key)) held.add(seat.key);
  }
  const guests = cast(people.size, hall.seed);
  if (hall.calm) {
    guests.forEach((guest, i) => {
      if (["right", "left", "both"].includes(guest.arms ?? "") && i % hall.calm!) guest.arms = ([undefined, "popcorn", "clap", "drink"] as const)[i % 4];
    });
  }
  let next = 0;
  const drawing = seats.map((seat) => {
    const place = `translate(${round(seat.x)} ${round(seat.y)}) rotate(${round(seat.turn)}) scale(${round(seat.size * 100) / 100})`;
    if (people.has(seat.key)) {
      return `<g data-seat="person" transform="${place}"><use href="#${id}t"/><g class="cn-guest" style="--d:${round(seat.x / hall.w * 1.6 + seat.row * .12)}s">${person(guests[next++])}</g></g>`;
    }
    return held.has(seat.key)
      ? `<g data-seat="taken" transform="${place}"><use href="#${id}t"/></g>`
      : `<g data-seat="free" transform="${place}"><use href="#${id}f"/></g>`;
  }).join("");
  return { svg: `<defs><g id="${id}f">${FREE_SEAT}</g><g id="${id}t">${TAKEN_SEAT}</g></defs>${drawing}`, box: `0 0 ${hall.w} ${height}` };
}

// ── Measuring ──────────────────────────────────────────────────────────────

const share = (a: Box, b: Box) =>
  Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1])) / ((a[2] - a[0]) * (a[3] - a[1]));
/** What must show of a seat before it counts. */
const backOf = (seat: Seat): Box => [seat.x - 27 * seat.size, seat.y - 70 * seat.size, seat.x + 27 * seat.size, seat.y - 24 * seat.size];
/** The box one person fills, hands up and hair included, turned with the seat. */
function wholePerson(seat: Seat): Box {
  const a = seat.turn * Math.PI / 180;
  const points = [[-41, -88], [41, -88], [-12, -100], [12, -100], [-31, 3], [31, 3]]
    .map(([x, y]) => [seat.x + (x * Math.cos(a) - y * Math.sin(a)) * seat.size, seat.y + (x * Math.sin(a) + y * Math.cos(a)) * seat.size]);
  const xs = points.map((point) => point[0]);
  const ys = points.map((point) => point[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

/** A part of an element, in shares of its width and height. */
export const partOf = (element: Element, left: number, top: number, width: number, height: number): Measured => ({
  getBoundingClientRect() {
    const box = element.getBoundingClientRect();
    return { left: box.left + box.width * left, top: box.top + box.height * top, right: box.left + box.width * (left + width), bottom: box.top + box.height * (top + height) };
  },
});
/** What the jumping figure really covers: popcorn, arm, body, and each leg and shoe, so a seat can stand between his legs. */
export const starParts = (element: Element): Measured[] => [
  [.01, .01, .42, .29], [.2, .27, .24, .17], [.37, .3, .4, .48], [.3, .74, .16, .16], [.18, .87, .22, .12], [.6, .73, .18, .11], [.72, .78, .14, .12], [.78, .84, .22, .13],
].map(([left, top, width, height]) => partOf(element, left, top, width, height));

export interface HallScene {
  hall: HallShape;
  /** No seat stands behind these. */
  behind: (Measured | null | undefined | false)[];
  /** These may cover an empty seat, never a person. */
  over?: (Measured | null | undefined | false)[];
  /** The ground the seats must stand on, when it is smaller than the drawing. */
  floor?: Element | null;
  /** The jumping figure, and the point of it (in shares) under which his own empty seat is. */
  star?: { element: Element; at: [x: number, y: number] } | null;
}

const present = <T,>(items: (T | null | undefined | false)[] = []): T[] => items.filter((item): item is T => Boolean(item));
const TRIES = 200;

/** Draws the hall into `svg`, which stands where the page put it. Nothing is drawn while the page has no size. */
export function fillHall(svg: SVGSVGElement, numbers: HallNumbers, scene: HallScene, id: string): void {
  const { total, taken } = hallNumbers(numbers);
  const { hall } = scene;
  const rows = [...hall.rows];
  const behind = present(scene.behind);
  const over = present(scene.over);
  svg.innerHTML = "";
  if (total === 0) return;

  let seats: Seat[] = [];
  let height = 0;
  let star: string | undefined;
  const empty = new Set<string>();
  for (let turn = 0, longer = 0; turn < TRIES; turn += 1) {
    ({ seats, height } = placeSeats({ ...hall, rows }));
    svg.setAttribute("viewBox", `0 0 ${hall.w} ${height}`);
    const frame = svg.getBoundingClientRect();
    if (!frame.width) return;
    const unit = hall.w / frame.width;
    const boxOf = (thing: Measured): Box => {
      const box = thing.getBoundingClientRect();
      return [(box.left - frame.left) * unit, (box.top - frame.top) * unit, (box.right - frame.left) * unit, (box.bottom - frame.top) * unit];
    };
    if (hall.tall && height / unit < hall.tall) {
      rows.unshift(hall.grow ? rows[0] + hall.grow : rows[1] ?? rows[0]);
      continue;
    }
    const solid = behind.map(boxOf);
    const floor: Box = scene.floor ? boxOf(scene.floor) : [0, -9999, hall.w, height + 4];
    const ground: Box = [Math.max(floor[0], -frame.left * unit), floor[1], Math.min(floor[2], (window.innerWidth - frame.left) * unit), floor[3]];
    const visible = seats.filter((seat) => share(backOf(seat), ground) > .62 && !solid.some((box) => share(backOf(seat), box) > .1));
    if (visible.length < total && turn < TRIES - 1) {
      rows[longer++ % rows.length] += 1;
      continue;
    }
    // A window of next to nothing has no room for a seat. The hall is drawn when there is room.
    if (!visible.length) return;
    // Too many: leave them out at the two ends of the back row.
    for (let end = 0; visible.length > total; end += 1) {
      if (end % 2) visible.shift();
      else visible.splice(visible.findLastIndex((seat) => seat.row === visible[0].row), 1);
    }
    seats = visible;
    if (scene.star && taken > 0) {
      const box = boxOf(scene.star.element);
      const x = box[0] + (box[2] - box[0]) * scene.star.at[0];
      const y = box[1] + (box[3] - box[1]) * scene.star.at[1];
      const far = (seat: Seat) => Math.hypot(seat.x - x, seat.y - 45 * seat.size - y);
      const own = seats.reduce((near, seat) => far(seat) < far(near) ? seat : near);
      star = own.key;
      // Nobody sits in front of it: the empty seat is the point of the picture.
      for (const seat of seats) {
        if (seat.row > own.row && share(backOf(own), [seat.x - 40 * seat.size, seat.y - 96 * seat.size, seat.x + 40 * seat.size, seat.y]) > .06) empty.add(seat.key);
      }
    }
    const covers = [...solid, ...over.map(boxOf)];
    for (const seat of seats) {
      const body = wholePerson(seat);
      if (share(body, ground) < .999 || covers.some((box) => share(body, box) > 0)) empty.add(seat.key);
    }
    break;
  }
  const drawing = drawHall({ hall: { ...hall, rows }, id, taken, seats, height, star, empty });
  svg.innerHTML = drawing.svg;
}

/**
 * The hall when everybody has come: each one whole, between two heights of the page (in pixels from the top of the
 * svg's own box). It takes the biggest people that fit: the more rows, the bigger they are.
 * `slope`: how many seats fewer in each row towards the front.
 */
export function fillFullHall(svg: SVGSVGElement, numbers: HallNumbers, room: Omit<HallShape, "rows" | "w" | "top" | "step"> & { width: number; height: number; slope?: number }, id: string): void {
  const { total } = hallNumbers(numbers);
  const { width, height, slope = 0, gap = 62, ...rest } = room;
  svg.innerHTML = "";
  if (total === 0 || width <= 0 || height <= 0) return;
  let fit: { rows: number[]; top: number; step: number } | undefined;
  for (let count = Math.min(14, total); count > 0 && !fit; count -= 1) {
    const rows: number[] = [];
    for (let i = 0, sum = 0; i < count; i += 1) {
      const until = (i + 1) * total / count + slope * ((count - 1) * (i + 1) / 2 - i * (i + 1) / 2);
      rows.push(Math.max(1, Math.round(until) - sum));
      sum += rows[i];
    }
    const sizes = rows.map((row) => width / row / gap);
    const top = 100 * sizes[0];
    const deep = SEAT_HIGH * sizes.slice(1).reduce((sum, size) => sum + size, 0);
    const step = deep ? (height - top - 5) / deep : 1;
    if (step >= .64 || count <= 3) fit = { rows, top, step: Math.min(Math.max(step, .3), 1.05) };
  }
  if (!fit) return;
  const hall: HallShape = { ...rest, gap, w: width, ...fit };
  const { seats, height: high } = placeSeats(hall);
  const drawing = drawHall({ hall, id, taken: seats.length, seats, height: high, empty: new Set() });
  svg.setAttribute("viewBox", drawing.box);
  svg.innerHTML = drawing.svg;
}
