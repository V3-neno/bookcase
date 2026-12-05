// The bookcase as a 3D scene: its measurements, and where every book on it stands.
//
// Everything is in scene px: the case is drawn at SCENE_W × SCENE_H and scaled to the window as a
// whole. x runs right, y down, z toward the reader; z = 0 is the front of the case. The eye is
// level with the middle of the case, EYE_DIST in front of it (the scene's CSS perspective).
//
// The layout is computed here, not by CSS: every book's place, size and turn is a number, so the
// book in hand can be put exactly where the shelf book is (same box, same viewpoint).

export const SCENE_W = 1400;
export const SCENE_H = 848;
export const EYE = { x: 700, y: 424 };
export const EYE_DIST = 2400;
/** How deep the shelves are, front of the case to the back panel */
export const DEPTH = 210;

/** The case: crown, base, sides (stiles) and the front edges of the two middle shelves */
export const CASE = {
  top: 30,
  base: { y: 814, h: 34 },
  stile: 26,
  stileInset: 8,
  edge: 26,
  innerLeft: 34,
  innerRight: 1366,
};
export const BAY_H = 244;
export const BAYS = [30, 300, 570];

/** Room between the books and the side walls */
const WALL_GAP = 10;
/** How far back the reviewed books' spines stand */
const FRONT_REVIEWED = -6;
/** Cover width to height: the same as the book in hand and the open book (bookLayout) */
export const COVER_RATIO = 0.68;

export type Pose = "upright" | "lean" | "flat";
export const LEAN_DEG = 7;

export interface ShelfLook {
  cloth: string;
  ink: string;
  height: number;
  thickness: number;
  bands: number;
}

export interface SceneBook<B> {
  kind: "book";
  book: B;
  pose: Pose;
  /** Centre of the book's box, and the z of its spine */
  cx: number;
  cy: number;
  front: number;
  /** Turn about the screen axis, in degrees */
  angle: number;
  /** Height (spine length), thickness (spine width), depth (cover width) */
  H: number;
  T: number;
  D: number;
}

export interface SceneFiller {
  kind: "filler";
  cx: number;
  cy: number;
  front: number;
  angle: number;
  H: number;
  T: number;
  D: number;
  cloth: string;
  /** Spine furniture: raised bands, gilt rules, a label; a paper jacket */
  finish: "plain" | "bands" | "rules";
  label: string | null;
  leather: boolean;
}

export type SceneItem<B> = SceneBook<B> | SceneFiller;

/** A small seeded random generator (mulberry32): the same shelf for the same books, on server and client */
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function seedOf(text: string) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** Cloths for the unlabelled books: the design's quieter family, and paper-coloured ones */
const CLOTHS = [
  "#5a2325", "#27422f", "#263f6a", "#44304e", "#414c56", "#57504a", "#672a2f", "#593b27",
  "#23535a", "#21335a", "#2c4a35", "#4a2e52", "#684829", "#22585b", "#2d364e", "#483326",
  "#30374a", "#295a57", "#68582f", "#325763", "#573a29",
];
const PAPERS = ["#a69a80", "#d0c4a8", "#dbd0b6", "#d6cab0", "#857055"];
const LABELS = ["#201410", "#4a2c1e", "#5a1f1f", "#5a3524", "#1f3a2c"];

/** The reviewed book's size on the shelf, from its look */
function sizeOf(look: ShelfLook) {
  const H = Math.round(196 + ((look.height - 205) / 54) * 30); // 196–226
  const T = Math.round(34 + ((look.thickness - 38) / 28) * 14); // 34–48
  return { H, T, D: H * COVER_RATIO };
}

function filler(random: () => number, x: number, floor: number, T: number, opts: { H?: number; angle?: number; y?: number } = {}): SceneFiller {
  const paper = random() < 0.14;
  const H = opts.H ?? Math.round(140 + random() * 66);
  const D = Math.round(H * (0.62 + random() * 0.1));
  const angle = opts.angle ?? 0;
  const r = random();
  const flat = angle === 90;
  return {
    kind: "filler",
    // lying flat: as wide as it is tall, as high as it is thick
    cx: x + (flat ? H : T) / 2,
    cy: (opts.y ?? floor) - (flat ? T : H) / 2,
    // nearly in line with the reviewed books: a book set far back shows the side of the one beside it
    // across its spine, and they look as if they go into each other
    front: -7 - Math.round(random() * 4),
    angle,
    H,
    T,
    D,
    cloth: paper ? PAPERS[Math.floor(random() * PAPERS.length)] : CLOTHS[Math.floor(random() * CLOTHS.length)],
    finish: r < 0.3 ? "plain" : r < 0.62 ? "rules" : "bands",
    label: paper || random() < 0.3 ? LABELS[Math.floor(random() * LABELS.length)] : null,
    leather: !paper && random() < 0.35,
  };
}

interface Placed<B> {
  book: B;
  look: ShelfLook;
  pose: Pose;
  /** A series book with the next one of its series right after it: no gap between them */
  joined: boolean;
  /** Share of the shelf's spare room after it */
  after: number;
}

/**
 * Shuffles the books over the shelves (a series stays together, in order), gives each a pose, and
 * lays out every shelf: the reviewed books, the books they lean on or lie on, and unlabelled books
 * filling the rest. Stable for the same books.
 */
export function layoutScene<B extends { slug: string; look: ShelfLook; series: { name: string; position: number | null } | null }>(
  books: B[],
): SceneItem<B>[][] {
  const random = rng(seedOf(books.map((b) => b.slug).join("|")));
  const units: B[][] = [];
  const series = new Map<string, B[]>();
  for (const book of books) {
    if (!book.series) units.push([book]);
    else if (series.has(book.series.name)) series.get(book.series.name)!.push(book);
    else {
      const unit = [book];
      series.set(book.series.name, unit);
      units.push(unit);
    }
  }
  for (const unit of series.values()) unit.sort((a, b) => (a.series?.position ?? 0) - (b.series?.position ?? 0));
  for (let i = units.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [units[i], units[j]] = [units[j], units[i]];
  }
  const shelves: B[][][] = BAYS.map(() => []);
  const count = (shelf: B[][]) => shelf.reduce((n, u) => n + u.length, 0);
  for (const unit of units) shelves.reduce((a, b) => (count(b) < count(a) ? b : a)).push(unit);

  return shelves.map((shelf, s) => {
    const floor = BAYS[s] + BAY_H;
    const placed: Placed<B>[] = shelf.flatMap((unit) =>
      unit.map((book, k) => {
        const r = random();
        const inSeries = unit.length > 1;
        return {
          book,
          look: book.look,
          pose: (inSeries ? "upright" : r < 0.16 ? "flat" : r < 0.36 ? "lean" : "upright") as Pose,
          joined: inSeries && k < unit.length - 1,
          after: 0.4 + random() * 1.4,
        };
      }),
    );
    const lean = Math.sin((LEAN_DEG * Math.PI) / 180);
    const widthOf = (p: Placed<B>) => {
      const { H, T } = sizeOf(p.look);
      if (p.pose === "flat") return H + 34;
      if (p.pose === "lean") return 34 + H * lean + T + 2;
      return T + 1;
    };
    // clear of the side walls at both ends
    const inner = CASE.innerRight - CASE.innerLeft - 2 * WALL_GAP;
    // Too full: stand books up until they fit, the flat ones first (they take the most room), from
    // the end of the shelf
    let used = placed.reduce((n, p) => n + widthOf(p), 0);
    for (const pose of ["flat", "lean"] as const) {
      for (let i = placed.length - 1; i >= 0 && used > inner; i--) {
        if (placed[i].pose !== pose) continue;
        used -= widthOf(placed[i]);
        placed[i].pose = "upright";
        used += widthOf(placed[i]);
      }
    }
    // The spare room, shared out between the gaps (before the first book and after each)
    const spare = Math.max(0, inner - used);
    const lead = 0.3 + random() * 1.2;
    const weights = [lead, ...placed.map((p) => (p.joined ? 0 : p.after))];
    const total = weights.reduce((a, b) => a + b, 0) || 1;
    const gaps = weights.map((w) => (spare * w) / total);

    const items: SceneItem<B>[] = [];
    let x = CASE.innerLeft + WALL_GAP;
    // A gap is filled with unlabelled books, edge to edge; what's too narrow for one stays air
    const fill = (width: number) => {
      let left = width;
      while (left >= 14) {
        let T = Math.round(14 + random() * 28);
        if (left - T < 14) T = Math.round(left - 1);
        if (T > 60) T = Math.round(left / 2);
        items.push(filler(random, x, floor, T));
        x += T + 1;
        left -= T + 1;
      }
      x += Math.max(0, left);
    };
    fill(gaps[0]);
    placed.forEach((p, i) => {
      const { H, T, D } = sizeOf(p.look);
      if (p.pose === "upright") {
        items.push({ kind: "book", book: p.book, pose: "upright", cx: x + T / 2, cy: floor - H / 2, front: FRONT_REVIEWED, angle: 0, H, T, D });
        x += T + 1;
      } else if (p.pose === "lean") {
        // An upright book to rest on, then the book leaning left against it, its foot a little away
        const supportH = Math.round(H * (0.82 + random() * 0.18));
        const support = filler(random, x, floor, 30 + Math.round(random() * 4) * 1, { H: supportH });
        items.push(support);
        x += support.T + 1;
        const foot = Math.min(H, supportH) * lean;
        const px = x + foot; // the pivot: the book's bottom-left corner
        const a = (-LEAN_DEG * Math.PI) / 180;
        // its centre, turned about the pivot
        const ox = T / 2;
        const oy = -H / 2;
        items.push({
          kind: "book",
          book: p.book,
          pose: "lean",
          cx: px + ox * Math.cos(a) - oy * Math.sin(a),
          cy: floor + ox * Math.sin(a) + oy * Math.cos(a),
          front: FRONT_REVIEWED,
          angle: -LEAN_DEG,
          H,
          T,
          D,
        });
        x = px + T * Math.cos(a) + 2;
      } else {
        // Lying flat on one or two unlabelled books
        const under = 1 + Math.floor(random() * 2);
        let y = floor;
        const start = x + 4;
        for (let k = 0; k < under; k++) {
          const t = 24 + Math.round(random() * 12);
          const len = H + 6 + Math.round(random() * 16);
          items.push(filler(random, start - 2 + Math.round(random() * 6), floor, t, { H: len, angle: 90, y }));
          y -= t;
        }
        items.push({ kind: "book", book: p.book, pose: "flat", cx: start + 4 + H / 2, cy: y - T / 2, front: FRONT_REVIEWED, angle: 90, H, T, D });
        x += H + 34;
      }
      fill(gaps[i + 1]);
    });
    return items;
  });
}
